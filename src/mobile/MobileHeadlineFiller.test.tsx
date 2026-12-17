import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewsCard } from '../types';
import { MobileHeadlineFiller, ROTATE_MS } from './MobileHeadlineFiller';

// jsdom applies no stylesheets. The portrait cell height is what the phone stylesheet assigns,
// so a reduced-motion render uses the same box the wall gives that cell.
const phoneCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../styles/mobile.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** Winning `height` for a portrait filler with exactly these classes (source order breaks ties). */
function portraitFillerHeight(classes: readonly string[]): number {
  const have = new Set(classes);
  let height = 0;
  let best = -1;
  for (const match of phoneCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declared = /(?:^|;)\s*height:\s*(\d+(?:\.\d+)?)px/.exec(match[2] ?? '');
    if (!declared) continue;
    const px = Number(declared[1]);
    for (const raw of (match[1] ?? '').split(',')) {
      const sel = raw.replace(/\s+/g, ' ').trim();
      if (!sel.includes(".m-app:not([data-landscape='1'])") || !sel.includes('.m-hfill')) continue;
      const subject = sel.split(' ').pop() ?? '';
      const required = [...subject.matchAll(/\.([A-Za-z0-9_-]+)/g)]
        .map((part) => part[1])
        .filter((name): name is string => Boolean(name));
      if (!required.includes('m-hfill') || required.some((name) => !have.has(name))) continue;
      if (required.length >= best) {
        best = required.length;
        height = px;
      }
    }
  }
  if (best < 0) throw new Error(`no portrait filler height for ${classes.join(' ')}`);
  return height;
}

function card(id: string, headline: string): NewsCard {
  return {
    id,
    source: 'ESPN',
    builtin: true,
    headline,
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

const cards = [
  card('a', 'First story'),
  card('b', 'Second story'),
  card('c', 'Third story'),
  card('d', 'Fourth story'),
];

describe('MobileHeadlineFiller', () => {
  it('narrow cell drops source and time', () => {
    render(
      <MobileHeadlineFiller
        cards={cards}
        now={3_600_000}
        onOpen={() => undefined}
        width={120}
        height={240}
      />,
    );
    expect(screen.getByText('First story')).toBeInTheDocument();
    expect(screen.getByText('Second story')).toBeInTheDocument();
    expect(screen.queryByText('Third story')).not.toBeInTheDocument();
    expect(screen.queryByText(/ESPN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ago/)).not.toBeInTheDocument();
    // A narrow cell stacks a smaller B2 thumbnail (the cell less its padding) over the headline.
    const thumbs = [...document.querySelectorAll<HTMLElement>('.nthumb')];
    expect(thumbs.map((t) => t.dataset.w)).toEqual(['98', '98']);
    expect(screen.getByRole('region')).toHaveClass('stacked', 'narrow');
  });

  it('a 2x2 or 1+3 cell stacks the 128 px thumbnail over the source and headline', () => {
    render(
      <MobileHeadlineFiller
        cards={cards}
        now={3_600_000}
        onOpen={() => undefined}
        width={186}
        height={400}
      />,
    );
    const region = screen.getByRole('region');
    expect(region).toHaveClass('stacked');
    expect(region).not.toHaveClass('narrow');
    const thumbs = [...document.querySelectorAll<HTMLElement>('.nthumb')];
    expect(thumbs.length).toBeGreaterThan(0);
    expect(thumbs.every((t) => t.dataset.w === '128')).toBe(true);
    // The feed's name stays on every row.
    expect(screen.getAllByText(/ESPN · /).length).toBe(thumbs.length);
  });

  it('a full-width cell keeps the thumbnail beside the headline', () => {
    render(<MobileHeadlineFiller cards={cards} now={0} onOpen={() => undefined} width={360} height={400} />);
    expect(screen.getByRole('region')).not.toHaveClass('stacked');
  });

  it('draws the 128 px B2 thumbnail on each row, never the feed picture', () => {
    render(
      <MobileHeadlineFiller
        cards={cards.map((c) => ({ ...c, image: 'ezimg://localhost/pic' }))}
        now={0}
        onOpen={() => undefined}
        width={360}
        height={400}
      />,
    );
    const thumbs = [...document.querySelectorAll<HTMLElement>('.nthumb')];
    expect(thumbs).toHaveLength(3);
    expect(thumbs.every((t) => t.dataset.w === '128')).toBe(true);
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
    expect(thumbs[0]?.querySelector('.nsport')).toHaveTextContent('NCAAF');
    expect(thumbs[1]?.dataset.look).not.toBe(thumbs[0]?.dataset.look);
  });

  it('controls shown leaves one whole row', () => {
    render(
      <MobileHeadlineFiller
        cards={cards}
        now={0}
        onOpen={() => undefined}
        width={200}
        height={400}
        controls
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Headlines')).not.toBeInTheDocument();
  });

  describe('rotation (as the desktop filler)', () => {
    afterEach(() => vi.useRealTimers());

    it('shows a new set every 20 s, held while pressed', () => {
      vi.useFakeTimers();
      render(
        <MobileHeadlineFiller
          cards={cards}
          now={0}
          onOpen={() => undefined}
          width={120}
          height={240}
          reducedMotion={false}
        />,
      );
      expect(screen.getByText('First story')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Next set ›' })).toBeNull();
      act(() => vi.advanceTimersByTime(ROTATE_MS));
      expect(screen.queryByText('First story')).toBeNull();
      expect(screen.getByText('Third story')).toBeInTheDocument();
      fireEvent.pointerDown(screen.getByRole('region'));
      act(() => vi.advanceTimersByTime(ROTATE_MS * 2));
      expect(screen.getByText('Third story')).toBeInTheDocument();
      fireEvent.pointerUp(screen.getByRole('region'));
      act(() => vi.advanceTimersByTime(ROTATE_MS));
      expect(screen.getByText('First story')).toBeInTheDocument();
    });

    it('with reduced motion it stays put and Next set moves on', () => {
      vi.useFakeTimers();
      render(
        <MobileHeadlineFiller
          cards={cards}
          now={0}
          onOpen={() => undefined}
          width={120}
          height={240}
          reducedMotion
        />,
      );
      expect(screen.getByText('First story')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(ROTATE_MS * 3));
      expect(screen.getByText('First story')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Next set ›' }));
      expect(screen.queryByText('First story')).toBeNull();
      expect(screen.getByRole('region', { name: /Headlines, 2 to 2 of 4/ })).toBeInTheDocument();
    });
  });

  it('keeps the Next set button out of the stacked story-row rule', () => {
    const rowRule = [...phoneCss.matchAll(/\.m-hfill\.stacked[^{]*button[^{]*\{/g)].map((m) =>
      (m[0] ?? '').replace(/\s+/g, ' ').trim(),
    );
    expect(rowRule).toEqual(['.m-hfill.stacked li > button {']);
  });

  it('stacked portrait cells under reduced motion keep Next set and a row (widths 120–272)', () => {
    for (let width = 120; width <= 272; width++) {
      for (const controls of [false, true]) {
        const classNames = ['m-hfill', 'stacked', 'rm'];
        if (width < 150) classNames.push('narrow');
        if (controls) classNames.push('ctl');
        const height = portraitFillerHeight(classNames);
        const label = `${width}px${controls ? ' with controls' : ''}`;
        const { unmount } = render(
          <MobileHeadlineFiller
            cards={cards}
            now={0}
            onOpen={() => undefined}
            width={width}
            height={height}
            controls={controls}
            reducedMotion
          />,
        );
        expect(screen.getAllByRole('listitem').length, label).toBeGreaterThanOrEqual(1);
        expect(screen.queryByRole('button', { name: 'Next set ›' }), label).not.toBeNull();
        unmount();
      }
    }
  });
});
