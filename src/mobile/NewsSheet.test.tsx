import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockBridge } from '../test/fixtures';
import type { FeedStatusView } from '../types';
import { FeedStatusSheet, NewsSheet } from './NewsSheet';

describe('NewsSheet', () => {
  it('back closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const bridge = mockBridge();
    bridge.getNews = async () => ({
      items: [
        {
          id: 'n1',
          feedId: 'espn-ncf',
          source: 'ESPN',
          builtin: true,
          headline: 'A saved headline',
          teaser: null,
          author: null,
          categories: [],
          via: null,
          at: 1,
          atFromFeed: true,
          firstSeen: 1,
          url: 'https://news.example.org/a',
          image: null,
          sport: 'college_football',
          teams: [],
          gameId: null,
          alsoIn: [],
          yourTeam: false,
          onTile: null,
        },
      ],
      rev: 1,
      counts: { stories: 1, feedsOn: 1, forYourTeams: 0 },
      updatedAt: 1,
      failing: 0,
      stale: false,
    });
    render(
      <NewsSheet
        id="n1"
        bridge={bridge}
        onClose={onClose}
        onWatch={() => undefined}
        openNews={async () => undefined}
      />,
    );
    expect(await screen.findByRole('heading', { name: 'A saved headline' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('FeedStatusSheet', () => {
  it("lists each feed's status and goes to Manage feeds", async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    vi.mocked(bridge.getFeeds).mockResolvedValue([
      status({ id: 'espn-ncf', label: 'ESPN College Football', state: 'working', lastOkAt: 1_000 }),
      status({ id: 'user-1', label: 'Campus wire', state: 'failing', builtin: false }),
      status({ id: 'espn-mlb', label: 'ESPN Baseball', state: 'paused', enabled: false }),
    ]);
    const onManage = vi.fn();
    render(<FeedStatusSheet bridge={bridge} feeds={[]} now={61_000} onClose={vi.fn()} onManage={onManage} />);
    const sheet = screen.getByRole('dialog', { name: 'Your feeds' });
    expect(await within(sheet).findByText('Campus wire')).toBeInTheDocument();
    expect(within(sheet).getByText('Not working')).toBeInTheDocument();
    expect(within(sheet).getByText('Updated 1 min ago')).toBeInTheDocument();
    expect(within(sheet).getByText('Paused')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Manage feeds' }));
    expect(onManage).toHaveBeenCalled();
  });
});

function status(over: Partial<FeedStatusView>): FeedStatusView {
  return {
    id: 'f',
    label: 'Feed',
    host: 'example.org',
    builtin: true,
    enabled: true,
    sport: null,
    team: null,
    order: 0,
    state: 'working',
    reason: null,
    lastOkAt: null,
    items: 0,
    hasImages: false,
    ...over,
  };
}
