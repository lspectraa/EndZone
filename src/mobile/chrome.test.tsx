import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChipRail,
  LivePill,
  OnScreenBar,
  PageChrome,
  RailChip,
  SectionHead,
  SettingsButton,
  TopBar,
} from './chrome';

describe('the phone’s page chrome (ez-033)', () => {
  it('is two bars: the wordmark, the live count and Settings, then one rail of chips', async () => {
    const onSettings = vi.fn();
    const pick = vi.fn();
    const { container } = render(
      <PageChrome>
        <TopBar>
          <LivePill count={13} />
          <SettingsButton onClick={onSettings} />
        </TopBar>
        <ChipRail label="Filters for this page">
          <RailChip on onClick={pick}>
            All
          </RailChip>
          <RailChip on={false} onClick={pick}>
            NFL
          </RailChip>
          <RailChip menu onClick={pick}>
            Filters
          </RailChip>
        </ChipRail>
      </PageChrome>,
    );
    expect(container.querySelector('.m-chrome')?.children).toHaveLength(2);
    expect(screen.getByRole('img', { name: 'EndZone' })).toBeInTheDocument();
    expect(screen.getByText(/13 live/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onSettings).toHaveBeenCalledOnce();
    const rail = within(screen.getByRole('region', { name: 'Filters for this page' }));
    expect(rail.getByRole('button', { name: 'All' })).toBePressed();
    expect(rail.getByRole('button', { name: 'NFL' })).not.toBePressed();
    // A plain button is not a toggle that is off.
    const more = rail.getByRole('button', { name: 'Filters' });
    expect(more).not.toHaveAttribute('aria-pressed');
    expect(more).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(more);
    expect(pick).toHaveBeenCalledOnce();
  });

  it('the docked bar says how many games are on screen and which is the program', async () => {
    const onOpen = vi.fn();
    const { rerender } = render(<OnScreenBar count={4} program="MVU–GBU" onOpen={onOpen} />);
    const bar = screen.getByRole('button');
    expect(bar).toHaveTextContent('4on screen · MVU–GBU PGMOpen MV ›');
    await userEvent.click(bar);
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<OnScreenBar count={1} program={null} onOpen={onOpen} />);
    expect(bar).toHaveTextContent('1on screenOpen MV ›');
  });

  it('a section’s title has its note, and one link at the most', async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <SectionHead
        id="t"
        title="Clips"
        note={3}
        action={{ label: 'See all', name: 'See all clips', onClick }}
      />,
    );
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Clips 3');
    await userEvent.click(screen.getByRole('button', { name: 'See all clips' }));
    expect(onClick).toHaveBeenCalledOnce();
    rerender(<SectionHead title="Clips" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the open page’s chip (ez-025)', () => {
  // The rail is 344 px wide and each chip 100 px. jsdom does no layout of its own.
  const ROW = { left: 16, right: 360 };
  const PAGES = ['Data', 'Baseball', 'Timing', 'Phone', 'Stream delay', 'Appearance', 'Favorites'];
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const row = this.parentElement;
      if (!this.matches('.m-fchip') || !row) return new DOMRect(ROW.left, 0, ROW.right - ROW.left);
      const left = ROW.left + [...row.children].indexOf(this) * 100 - row.scrollLeft;
      return new DOMRect(left, 0, 100, 44);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const rail = (page: string) => (
    <ChipRail label="Pages" current={page}>
      {PAGES.map((p) => (
        <RailChip key={p} on={p === page} onClick={vi.fn()}>
          {p}
        </RailChip>
      ))}
    </ChipRail>
  );
  const chip = (name: string) => screen.getByRole('button', { name }).getBoundingClientRect();
  const shown = (name: string) => chip(name).left >= ROW.left && chip(name).right <= ROW.right;

  it('is in view whole, also when half of it already was', () => {
    const { rerender } = render(rail('Appearance'));
    expect(shown('Appearance')).toBe(true);
    rerender(rail('Data'));
    expect(shown('Data')).toBe(true);
    // The fourth chip ends 56 px past the edge: a browser takes that for "in view".
    expect(shown('Phone')).toBe(false);
    rerender(rail('Phone'));
    expect(shown('Phone')).toBe(true);
    // Some of the next one shows, so the row looks like it goes on.
    expect(chip('Stream delay').left).toBeLessThan(ROW.right);
  });

  it('a rail of filters stays where the user left it', () => {
    const plain = (page: string) => (
      <ChipRail label="Filters">
        {PAGES.map((p) => (
          <RailChip key={p} on={p === page} onClick={vi.fn()}>
            {p}
          </RailChip>
        ))}
      </ChipRail>
    );
    const { rerender } = render(plain('Data'));
    rerender(plain('Favorites'));
    expect(screen.getByRole('region', { name: 'Filters' }).scrollLeft).toBe(0);
  });
});
