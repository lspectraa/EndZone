import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { vi } from 'vitest';
import { DEFAULT_NEWS_FILTERS, type NewsFilterState } from './NewsFilters';
import { NewsCard } from './NewsCard';
import { NewsPage } from './NewsPage';
import { FeedAside } from './FeedAside';
import { mockBridge } from '../../test/fixtures';
import type { FeedStatusView, NewsFeedPref, NewsPage as Page, NewsView } from '../../types';
import { game } from '../../test/fixtures';

function story(over: Partial<NewsView> = {}): NewsView {
  return {
    id: 'n1',
    feedId: 'espn-ncf',
    source: 'ESPN College Football',
    builtin: true,
    headline: 'Cedar walks it off',
    teaser: 'A short teaser',
    author: 'Ada',
    categories: [],
    via: null,
    at: new Date(2026, 11, 11, 12).getTime(),
    atFromFeed: true,
    firstSeen: 1,
    url: 'https://example.org/a',
    image: null,
    sport: 'college_football',
    teams: ['Cedar'],
    gameId: null,
    alsoIn: [],
    yourTeam: false,
    onTile: null,
    ...over,
  };
}

function result(items: NewsView[], over: Partial<Page> = {}): Page {
  return {
    items,
    rev: 1,
    counts: { stories: items.length, feedsOn: 2, forYourTeams: items.filter((i) => i.yourTeam).length },
    updatedAt: new Date(2026, 11, 11, 11).getTime(),
    failing: 0,
    stale: false,
    ...over,
  };
}

const FEEDS: NewsFeedPref[] = [
  { id: 'espn-ncf', label: 'ESPN College Football', url: '', enabled: true, builtin: true },
  { id: 'yahoo-cfb', label: 'Yahoo Sports College Football', url: '', enabled: true, builtin: true },
];

function Harness({
  bridge,
  items,
  now,
  feeds = FEEDS,
}: {
  bridge: ReturnType<typeof mockBridge>;
  items?: NewsView[];
  now: number;
  feeds?: NewsFeedPref[];
}) {
  const [filters, setFilters] = useState<NewsFilterState>(DEFAULT_NEWS_FILTERS);
  if (items) vi.mocked(bridge.getNews).mockResolvedValue(result(items));
  return (
    <NewsPage
      bridge={bridge}
      now={now}
      filters={filters}
      onFilters={setFilters}
      feeds={feeds}
      favorites={[]}
      games={[]}
      onOpen={vi.fn()}
      onManage={vi.fn()}
    />
  );
}

describe('NewsPage', () => {
  it('filters by sport/source/team', async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 11, 11, 15).getTime();
    const bridge = mockBridge();
    render(
      <Harness
        bridge={bridge}
        now={now}
        items={[
          story({
            id: 'a',
            headline: 'Cedar story',
            sport: 'college_football',
            source: 'ESPN College Football',
          }),
          story({
            id: 'b',
            headline: 'Harbor hockey',
            sport: 'hockey',
            source: 'Yahoo Sports Hockey',
            feedId: 'yahoo',
          }),
          story({
            id: 'c',
            headline: 'My Cedar note',
            sport: 'college_football',
            source: 'Campus wire',
            builtin: false,
            yourTeam: true,
            feedId: 'mine',
          }),
        ]}
      />,
    );
    expect(await screen.findByRole('heading', { name: 'Cedar story' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /^NCAA Football/ }));
    expect(screen.queryByRole('heading', { name: 'Harbor hockey' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'My Cedar note' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'ESPN' }));
    expect(screen.queryByRole('heading', { name: 'My Cedar note' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Cedar story' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'All' }));
    await user.click(screen.getByRole('button', { name: '★ My teams' }));
    expect(screen.getByRole('heading', { name: 'My Cedar note' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Cedar story' })).toBeNull();
  });

  it('groups Today/Yesterday/Earlier', async () => {
    const now = new Date(2026, 11, 11, 15).getTime();
    const bridge = mockBridge();
    render(
      <Harness
        bridge={bridge}
        now={now}
        items={[
          story({ id: 't', headline: 'Today story', at: new Date(2026, 11, 11, 9).getTime() }),
          story({ id: 'y', headline: 'Yesterday story', at: new Date(2026, 11, 10, 9).getTime() }),
          story({ id: 'e', headline: 'Earlier story', at: new Date(2026, 11, 8, 9).getTime() }),
        ]}
      />,
    );
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    const today = screen.getByRole('heading', { name: 'Today' }).closest('section') as HTMLElement;
    expect(within(today).getByRole('heading', { name: 'Today story' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('heading', { name: 'Yesterday' }).closest('section') as HTMLElement).getByText(
        'Yesterday story',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('heading', { name: 'Earlier' }).closest('section') as HTMLElement).getByText(
        'Earlier story',
      ),
    ).toBeInTheDocument();
  });

  it('empty, first-fetch, offline and no-match states', async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 11, 11, 15).getTime();
    const pending = mockBridge();
    vi.mocked(pending.getNews).mockReturnValue(new Promise(() => undefined));
    const first = render(
      <NewsPage
        bridge={pending}
        now={now}
        filters={DEFAULT_NEWS_FILTERS}
        onFilters={vi.fn()}
        feeds={FEEDS}
        favorites={[]}
        games={[]}
        onOpen={vi.fn()}
        onManage={vi.fn()}
      />,
    );
    expect(screen.getByText(/Getting headlines/)).toBeInTheDocument();
    first.unmount();

    const off = mockBridge();
    vi.mocked(off.getNews).mockResolvedValue(result([]));
    const offView = render(
      <NewsPage
        bridge={off}
        now={now}
        filters={DEFAULT_NEWS_FILTERS}
        onFilters={vi.fn()}
        feeds={FEEDS.map((feed) => ({ ...feed, enabled: false }))}
        favorites={[]}
        games={[]}
        onOpen={vi.fn()}
        onManage={vi.fn()}
      />,
    );
    expect(await screen.findByText(/All feeds are off/)).toBeInTheDocument();
    offView.unmount();

    const stale = mockBridge();
    vi.mocked(stale.getNews).mockResolvedValue(
      result([story()], { stale: true, updatedAt: now - 2 * 3_600_000 }),
    );
    const staleView = render(
      <NewsPage
        bridge={stale}
        now={now}
        filters={DEFAULT_NEWS_FILTERS}
        onFilters={vi.fn()}
        feeds={FEEDS}
        favorites={[]}
        games={[]}
        onOpen={vi.fn()}
        onManage={vi.fn()}
      />,
    );
    expect(await screen.findByText(/Can't reach the feeds right now/)).toBeInTheDocument();
    staleView.unmount();

    const none = mockBridge();
    render(<Harness bridge={none} now={now} items={[story({ sport: 'hockey', headline: 'Only hockey' })]} />);
    await screen.findByRole('heading', { name: 'Only hockey' });
    await user.click(screen.getByRole('tab', { name: /^NCAA Football/ }));
    expect(screen.getByText(/No stories match/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('heading', { name: 'Only hockey' })).toBeInTheDocument();
  });

  it('Show more pages with before', async () => {
    const user = userEvent.setup();
    const now = new Date(2026, 11, 11, 15).getTime();
    const bridge = mockBridge();
    const first = Array.from({ length: 60 }, (_, i) =>
      story({ id: `n${i}`, headline: `Story ${i}`, at: 50_000 - i }),
    );
    const queries: Array<{ before?: number | null; beforeId?: string | null }> = [];
    vi.mocked(bridge.getNews).mockImplementation(async (query) => {
      queries.push({ before: query?.before, beforeId: query?.beforeId });
      if (query?.before != null)
        return result([
          // Same time as the cursor, later id: the next story in order (Dec 10 audit E5).
          story({ id: 'n59z', headline: 'Same minute story', at: query.before }),
          story({ id: 'older', headline: 'Older story', at: query.before - 1 }),
        ]);
      return result(first);
    });
    render(
      <NewsPage
        bridge={bridge}
        now={now}
        filters={DEFAULT_NEWS_FILTERS}
        onFilters={vi.fn()}
        feeds={FEEDS}
        favorites={[]}
        games={[]}
        onOpen={vi.fn()}
        onManage={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByRole('heading', { name: 'Older story' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Same minute story' })).toBeInTheDocument();
    expect(queries.some((q) => q.before === 50_000 - 59 && q.beforeId === 'n59')).toBe(true);
  });
});

describe('NewsCard', () => {
  it('+N sources and game chip', () => {
    const now = new Date(2026, 11, 11, 15).getTime();
    render(
      <NewsCard
        now={now}
        onOpen={vi.fn()}
        item={story({ alsoIn: ['yahoo-cfb', 'espn-ncb'], onTile: 1, gameId: 'g1' })}
        game={game('g1', { status: 'final' })}
      />,
    );
    expect(screen.getByText('+2 sources')).toBeInTheDocument();
    expect(screen.getByText('Live · Tile 2')).toBeInTheDocument();
  });

  it('shows the generated B2 thumbnail and the category, never the feed picture', () => {
    render(
      <NewsCard
        now={0}
        onOpen={vi.fn()}
        item={story({
          headline: 'Quarterback enters the transfer portal',
          image: 'ezimg://localhost/abc',
        })}
      />,
    );
    const thumb = document.querySelector<HTMLElement>('.nc .nthumb');
    expect(thumb?.dataset.w).toBe('232');
    expect(thumb?.querySelector('.nword')).toHaveTextContent('PORTAL');
    expect(thumb?.querySelector('.nsport')).toHaveTextContent('NCAAF');
    expect(screen.getByText('Transfer portal + recruiting')).toBeInTheDocument();
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
    expect(document.querySelector('.nc-strip')).toBeNull();
  });
});

describe('News page looks', () => {
  it('walks the whole list so no card shares a look with the card above it', async () => {
    const now = new Date(2026, 11, 11, 15).getTime();
    const items = Array.from({ length: 8 }, (_, i) =>
      story({ id: `s${i}`, headline: `Story ${i}`, at: new Date(2026, 11, 11 - (i % 3), 9, i).getTime() }),
    );
    render(<Harness bridge={mockBridge()} now={now} items={items} />);
    await screen.findByRole('heading', { name: 'Story 0' });
    const looks = [...document.querySelectorAll<HTMLElement>('.nc .nthumb')].map((t) => t.dataset.look);
    expect(looks).toHaveLength(8);
    for (let i = 1; i < looks.length; i++) expect(looks[i]).not.toBe(looks[i - 1]);
  });
});

describe('FeedAside', () => {
  it('status dots and Manage feeds', async () => {
    const user = userEvent.setup();
    const onManage = vi.fn();
    const feeds: FeedStatusView[] = [
      {
        id: 'espn-ncf',
        label: 'ESPN College Football',
        host: 'www.espn.com',
        builtin: true,
        enabled: true,
        sport: 'college_football',
        team: null,
        order: 0,
        state: 'working',
        reason: null,
        lastOkAt: 1,
        items: 4,
        hasImages: false,
      },
      {
        id: 'yahoo-cfb',
        label: 'Yahoo Sports College Football',
        host: 'sports.yahoo.com',
        builtin: true,
        enabled: true,
        sport: 'college_football',
        team: null,
        order: 1,
        state: 'failing',
        reason: "yahoo didn't answer",
        lastOkAt: null,
        items: 0,
        hasImages: false,
      },
    ];
    render(<FeedAside feeds={feeds} now={1 + 4 * 60_000} onManage={onManage} />);
    expect(document.querySelector('.nf-dot-working')).toBeTruthy();
    expect(document.querySelector('.nf-dot-failing')).toBeTruthy();
    expect(screen.getByText('Updated 4 min ago')).toBeInTheDocument();
    expect(screen.getByText('Not working')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage feeds' }));
    expect(onManage).toHaveBeenCalled();
  });
});
