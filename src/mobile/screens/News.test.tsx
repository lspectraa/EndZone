import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
      items: [item(), item({ id: 'n2', source: 'My notes', builtin: false, headline: 'A note I added', yourTeam: false, onTile: null, alsoIn: [] })],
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
});
