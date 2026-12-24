import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { mockBridge } from '../../test/fixtures';
import type { NewsPage, NewsView } from '../../types';
import { NewsSummary } from './NewsSummary';

function view(over: Partial<NewsView> = {}): NewsView {
  return {
    id: 'n1',
    feedId: 'espn-ncf',
    source: 'ESPN College Football',
    builtin: true,
    headline: 'Plain headline',
    teaser: 'A <b>teaser</b> with <script>alert(1)</script>',
    author: 'Ada',
    categories: ['Rankings', 'Scores', 'Extra', 'Fourth'],
    via: null,
    at: 1,
    atFromFeed: true,
    firstSeen: 1,
    url: 'https://example.org/story',
    image: null,
    sport: 'college_football',
    teams: ['Cedar'],
    gameId: 'g1',
    alsoIn: ['yahoo-cfb'],
    yourTeam: true,
    onTile: 1,
    ...over,
  };
}

function page(item: NewsView): NewsPage {
  return {
    items: [item],
    rev: 1,
    counts: { stories: 1, feedsOn: 1, forYourTeams: 1 },
    updatedAt: 1,
    failing: 0,
    stale: false,
  };
}

describe('NewsSummary', () => {
  it('shows teaser, author, categories, never HTML', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockResolvedValue(page(view()));
    render(<NewsSummary id="n1" bridge={bridge} onClose={vi.fn()} onWatch={vi.fn()} openNews={vi.fn()} />);
    expect(await screen.findByText(/A <b>teaser<\/b> with <script>alert\(1\)<\/script>/)).toBeInTheDocument();
    expect(screen.getByText('By Ada')).toBeInTheDocument();
    expect(screen.getByText('Rankings')).toBeInTheDocument();
    expect(screen.getByText('Scores')).toBeInTheDocument();
    expect(screen.getByText('Extra')).toBeInTheDocument();
    expect(screen.queryByText('Fourth')).toBeNull();
    expect(screen.getByText('YOUR TEAM')).toBeInTheDocument();
    expect(screen.getByText('ON NOW')).toBeInTheDocument();
    expect(document.querySelector('b, script')).toBeNull();
    const foot = document.querySelector('.news-foot')?.textContent ?? '';
    expect(foot).toContain('Provided by ESPN.');
    expect(foot).toContain('Also in 1 other feed.');
  });

  it('heads the summary with the generated B2 art, not the feed picture', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockResolvedValue(
      page(view({ headline: 'Coach fired after five seasons', image: 'ezimg://localhost/abc' })),
    );
    render(<NewsSummary id="n1" bridge={bridge} onClose={vi.fn()} onWatch={vi.fn()} openNews={vi.fn()} />);
    await screen.findByText('By Ada');
    const art = document.querySelector<HTMLElement>('.news-hero .nthumb');
    expect(art?.querySelector('.nword')).toHaveTextContent('COACHING');
    expect(art?.querySelector('.nsport')).toHaveTextContent('NCAAF');
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
  });

  it('Open article calls openNews(id)', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const openNews = vi.fn();
    const onClose = vi.fn();
    vi.mocked(bridge.getNews).mockResolvedValue(page(view()));
    render(<NewsSummary id="n1" bridge={bridge} onClose={onClose} onWatch={vi.fn()} openNews={openNews} />);
    await user.click(await screen.findByRole('button', { name: 'Open article' }));
    expect(openNews).toHaveBeenCalledWith('n1');
    expect(onClose).toHaveBeenCalled();
  });

  it('no link disables Open article', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const openNews = vi.fn();
    vi.mocked(bridge.getNews).mockResolvedValue(page(view({ url: null })));
    render(<NewsSummary id="n1" bridge={bridge} onClose={vi.fn()} onWatch={vi.fn()} openNews={openNews} />);
    const button = await screen.findByRole('button', { name: 'Open article' });
    expect(button).toBeDisabled();
    expect(screen.getByText('This story has no link')).toBeInTheDocument();
    await user.click(button);
    expect(openNews).not.toHaveBeenCalled();
  });

  it('a story that is gone, or can’t be read, says so instead of loading for ever (ez-025)', async () => {
    const gone = mockBridge();
    const { unmount } = render(
      <NewsSummary id="n1" bridge={gone} onClose={vi.fn()} onWatch={vi.fn()} openNews={vi.fn()} />,
    );
    expect(await screen.findByText('This story is no longer in your feeds.')).toBeInTheDocument();
    expect(screen.queryByText('Loading story')).toBeNull();
    unmount();
    const broken = mockBridge();
    vi.mocked(broken.getNews).mockRejectedValue(new Error('The news file could not be read'));
    render(<NewsSummary id="n1" bridge={broken} onClose={vi.fn()} onWatch={vi.fn()} openNews={vi.fn()} />);
    expect(await screen.findByText('The news file could not be read')).toBeInTheDocument();
  });

  it('names the story’s teams and leaves out ids that are only numbers (ez-025)', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockResolvedValue(page(view({ teams: ['Cedar', '333'] })));
    render(<NewsSummary id="n1" bridge={bridge} onClose={vi.fn()} onWatch={vi.fn()} openNews={vi.fn()} />);
    expect(await screen.findByText('Cedar')).toBeInTheDocument();
    expect(screen.queryByText('333')).toBeNull();
  });
});
