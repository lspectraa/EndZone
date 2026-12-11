import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockBridge } from '../test/fixtures';
import { NewsSheet } from './NewsSheet';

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
      <NewsSheet id="n1" bridge={bridge} onClose={onClose} onWatch={() => undefined} openNews={async () => undefined} />,
    );
    expect(await screen.findByRole('heading', { name: 'A saved headline' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
