import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { clip } from '../../test/clips';
import { game } from '../../test/fixtures';
import { ClipCards } from './ClipCards';

function cards(over: Partial<ComponentProps<typeof ClipCards>> = {}) {
  const on = { onPlay: vi.fn(), onSettings: vi.fn() };
  const view = render(
    <ClipCards strip="list" clips={[clip('a'), clip('b')]} games={[]} now={0} {...on} {...over} />,
  );
  return { ...on, ...view, user: userEvent.setup() };
}

describe('ClipCards', () => {
  it('shows each clip’s title, channel, age and length', () => {
    cards({ clips: [clip('a'), clip('b', { durationSecs: 0 })], now: 60_000 });
    const [a, b] = screen.getAllByRole('listitem');
    expect(a).toHaveTextContent('Clip a');
    expect(a).toHaveTextContent('Placeholder channel · 1 min ago');
    expect(a).toHaveTextContent('0:48');
    expect(b!.querySelector('.clip-len')).toBeNull();
  });

  it('is one focus stop per card, and plays from the card, its title and its art', async () => {
    const { onPlay, user } = cards();
    const [a, b] = screen.getAllByRole('listitem');
    expect(a).toHaveAttribute('data-focus-card');
    expect(a!.closest('[data-focus-row]')).not.toBeNull();
    a!.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(
      within(b!).getByRole('button', { name: 'Play clip: Clip b, 0:48, Placeholder channel' }),
    );
    await user.click(b!.querySelector('.mq-hit')!);
    expect(onPlay.mock.calls.map((c) => c[0])).toEqual(['a', 'a', 'b', 'b']);
  });

  it('draws the two teams of the game a clip names, and the plain mark otherwise', () => {
    const { container } = cards({
      clips: [clip('a', { gameId: 'g1' }), clip('b', { gameId: 'gone' })],
      games: [game('g1')],
    });
    const [a, b] = container.querySelectorAll('.nthumb');
    expect(a).toHaveAttribute('data-teams', '2');
    expect(b).toHaveAttribute('data-tier', 'generic');
    // Never a remote picture: the content policy would block it.
    expect(container.querySelector('img[src^="http"]')).toBeNull();
  });

  it('asks for the key, says there are no clips yet, or shows nothing', async () => {
    const { onSettings, user, unmount } = cards({ strip: 'no_key', clips: [] });
    expect(screen.getByText(/need a video API key/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open News & clips' }));
    expect(onSettings).toHaveBeenCalledOnce();
    unmount();

    const none = cards({ strip: 'empty', clips: [] });
    expect(screen.getByText(/No clips yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    none.unmount();

    expect(cards({ strip: 'hidden', clips: [] }).container).toBeEmptyDOMElement();
  });
});
