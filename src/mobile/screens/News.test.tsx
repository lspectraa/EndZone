import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FeedStatusView, NewsFeedPref, NewsPage } from '../../types';
import { mockBridge } from '../../test/fixtures';
import type { NewsView } from '../../types';
import { News } from './News';

function item(over: Partial<NewsView> = {}): NewsView {
  return {
    id: 'n1',
    feedId: 'espn-ncf',
    source: 'ESPN College Football',
    builtin: true,
    headline: 'Walk-on throws for three scores',
    teaser: 'This teaser stays off the phone card',
    author: null,
    categories: [],
    via: null,
    at: 1_000,
    atFromFeed: true,
    firstSeen: 1_000,
    url: 'https://news.example.org/story',
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    alsoIn: ['yahoo-cfb', 'user-1'],
    yourTeam: true,
    onTile: 0,
    ...over,
  };
}

describe('mobile News', () => {
  it('chips and cards', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    bridge.getNews = async () => ({
      items: [
        item(),
        item({
          id: 'n2',
          source: 'My notes',
          builtin: false,
          headline: 'A note I added',
          yourTeam: false,
          onTile: null,
          alsoIn: [],
        }),
      ],
      rev: 1,
      counts: { stories: 2, feedsOn: 2, forYourTeams: 1 },
      updatedAt: 1_000,
      failing: 1,
      stale: false,
    });
    const onFeeds = vi.fn();
    render(<News bridge={bridge} now={61_000} games={[]} onOpen={() => undefined} onFeeds={onFeeds} />);
    expect(await screen.findByText('Walk-on throws for three scores')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'ALL' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'ESPN' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'YAHOO' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'ADDED BY YOU' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '☆ MY TEAMS' })).toBeInTheDocument();
    expect(screen.getByText('Walk-on throws for three scores')).toBeInTheDocument();
    expect(screen.getByText('YOUR TEAM')).toBeInTheDocument();
    expect(screen.getByText('ON NOW')).toBeInTheDocument();
    expect(screen.getByText('+2 sources')).toBeInTheDocument();
    expect(screen.queryByText('This teaser stays off the phone card')).not.toBeInTheDocument();
    expect(screen.getByText(/feed needs attention/)).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'ADDED BY YOU' }));
    expect(screen.getByText('A note I added')).toBeInTheDocument();
    expect(screen.queryByText('Walk-on throws for three scores')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Feeds' }));
    expect(onFeeds).toHaveBeenCalled();
  });

  it('counts, the attention link, feed status and the team filter', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const queries: Array<{ team?: string | null }> = [];
    vi.mocked(bridge.getNews).mockImplementation(async (query) => {
      queries.push({ team: query?.team });
      return page(
        [
          item({ teams: ['LSU'], headline: 'Tigers story' }),
          item({ id: 'n2', teams: ['UGA'], headline: 'Dawgs story', yourTeam: false, alsoIn: [] }),
        ],
        { failing: 2 },
      );
    });
    const statuses: FeedStatusView[] = [
      status({ id: 'espn-ncf', label: 'ESPN College Football', state: 'working', lastOkAt: 1_000 }),
      status({ id: 'user-1', label: 'Campus wire', state: 'failing', builtin: false }),
    ];
    vi.mocked(bridge.getFeeds).mockResolvedValue(statuses);
    const onFeeds = vi.fn();
    render(
      <News
        bridge={bridge}
        now={61_000}
        games={[]}
        feeds={FEEDS}
        favorites={[{ id: 'LSU', name: 'LSU Tigers', abbr: 'LSU', sport: 'college_football' }]}
        onOpen={() => undefined}
        onFeeds={onFeeds}
      />,
    );
    expect(await screen.findByText('Dawgs story')).toBeInTheDocument();
    expect(screen.getByText(/for your teams/).textContent).toBe('1 for your teams');
    expect(screen.getByText(/stories$/).textContent).toBe('2 stories');

    await user.click(screen.getByRole('button', { name: /2 feeds need attention/ }));
    expect(onFeeds).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Feed status' }));
    const sheet = screen.getByRole('dialog', { name: 'Your feeds' });
    expect(within(sheet).getByText('Campus wire')).toBeInTheDocument();
    expect(within(sheet).getByText('Not working')).toBeInTheDocument();
    expect(within(sheet).getByText('Updated 1 min ago')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Manage feeds' }));
    expect(onFeeds).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog', { name: 'Your feeds' })).toBeNull();

    const teams = screen.getByRole('group', { name: 'Team' });
    await user.click(within(teams).getByRole('button', { name: 'LSU Tigers' }));
    expect(within(teams).getByRole('button', { name: 'LSU Tigers' })).toHaveAttribute('aria-pressed', 'true');
    expect(queries.at(-1)?.team).toBe('LSU');
    expect(screen.queryByText('Dawgs story')).toBeNull();
    await user.selectOptions(within(teams).getByRole('combobox', { name: 'Any team' }), 'UGA');
    expect(queries.at(-1)?.team).toBe('UGA');
    expect(screen.getByText('Dawgs story')).toBeInTheDocument();
    expect(screen.queryByText('Tigers story')).toBeNull();
  });

  it('Show more pages past 60 stories with a cursor', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const first = Array.from({ length: 60 }, (_, i) =>
      item({ id: `n${i}`, headline: `Story ${i}`, at: 50_000 - i, alsoIn: [] }),
    );
    const cursors: Array<{ before?: number | null; beforeId?: string | null }> = [];
    vi.mocked(bridge.getNews).mockImplementation(async (query) => {
      cursors.push({ before: query?.before, beforeId: query?.beforeId });
      if (query?.before != null)
        return page([item({ id: 'old', headline: 'Older story', at: query.before - 1 })]);
      return page(first);
    });
    render(<News bridge={bridge} now={61_000} games={[]} onOpen={() => undefined} onFeeds={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Older story')).toBeInTheDocument();
    expect(screen.getByText('Story 0')).toBeInTheDocument();
    expect(cursors.some((q) => q.before === 50_000 - 59 && q.beforeId === 'n59')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('stale, all-off and no-match states', async () => {
    const user = userEvent.setup();
    const stale = mockBridge();
    vi.mocked(stale.getNews).mockResolvedValue(page([item()], { stale: true, updatedAt: 1_000 }));
    const staleView = render(
      <News bridge={stale} now={121_000} games={[]} onOpen={() => undefined} onFeeds={vi.fn()} />,
    );
    expect(
      await screen.findByText(/Can't reach the feeds right now · showing what was saved 2 min ago/),
    ).toBeInTheDocument();
    staleView.unmount();

    const off = mockBridge();
    const onFeeds = vi.fn();
    const offView = render(
      <News
        bridge={off}
        now={1_000}
        games={[]}
        feeds={FEEDS.map((feed) => ({ ...feed, enabled: false }))}
        onOpen={() => undefined}
        onFeeds={onFeeds}
      />,
    );
    expect(await screen.findByText(/All feeds are off/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage feeds' }));
    expect(onFeeds).toHaveBeenCalled();
    offView.unmount();

    const none = mockBridge();
    vi.mocked(none.getNews).mockResolvedValue(page([item({ sport: 'hockey', headline: 'Only hockey' })]));
    render(<News bridge={none} now={1_000} games={[]} onOpen={() => undefined} onFeeds={vi.fn()} />);
    await screen.findByText('Only hockey');
    await user.click(screen.getByRole('tab', { name: 'CFB' }));
    expect(screen.getByText(/No stories match/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Only hockey')).toBeInTheDocument();
  });
});

const FEEDS: NewsFeedPref[] = [
  { id: 'espn-ncf', label: 'ESPN College Football', url: '', enabled: true, builtin: true },
  { id: 'user-1', label: 'Campus wire', url: 'https://example.org/rss', enabled: true, builtin: false },
];

function page(items: NewsView[], over: Partial<NewsPage> = {}): NewsPage {
  return {
    items,
    rev: 1,
    counts: { stories: items.length, feedsOn: 2, forYourTeams: items.filter((i) => i.yourTeam).length },
    updatedAt: 1_000,
    failing: 0,
    stale: false,
    ...over,
  };
}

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
