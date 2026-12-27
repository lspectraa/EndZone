import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { clip, PICTURE, picture, settle, shows } from '../../test/clips';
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
  it('shows the video’s own picture once it has loaded, and the app’s art until then', () => {
    cards({ clips: [clip('a', { image: PICTURE }), clip('b')] });
    const [a, b] = screen.getAllByRole('listitem');
    expect(picture(a!)).toHaveAttribute('src', PICTURE);
    expect(picture(a!)).toHaveAttribute('alt', '');
    expect(shows(a!)).toBe('art');
    settle(a!, 'load');
    expect(shows(a!)).toBe('picture');
    // The play mark and the length stay on it.
    expect(a!.querySelector('.clip-go svg')).not.toBeNull();
    expect(a).toHaveTextContent('0:48');
    // No picture: the art alone, with no image that could break.
    expect(picture(b!)).toBeNull();
    expect(b!.querySelector('.nthumb')).not.toBeNull();
  });

  it('goes back to the art, exactly as without a picture, when the picture fails', () => {
    const plain = cards({ clips: [clip('a')] });
    const art = plain.container.querySelector('.clip-art')!.outerHTML;
    plain.unmount();

    const { container } = cards({ clips: [clip('a', { image: PICTURE })] });
    const card = screen.getByRole('listitem');
    settle(card, 'error');
    expect(picture(card)).toBeNull();
    // The gradient ids differ from one drawing to the next.
    const ids = (html: string) => html.replace(/(id="|#)\w+sh(?=[")])/g, '$1sh');
    expect(ids(container.querySelector('.clip-art')!.outerHTML)).toBe(ids(art));
  });

  it('tries again when another picture comes for the same clip', () => {
    const on = { onPlay: vi.fn(), onSettings: vi.fn() };
    const row = (image: string | null) => (
      <ClipCards strip="list" clips={[clip('a', { image })]} games={[]} now={0} {...on} />
    );
    const { rerender } = render(row(null));
    const card = screen.getByRole('listitem');
    expect(shows(card)).toBe('art');
    // It has been downloaded: the next snapshot has its address.
    rerender(row(PICTURE));
    settle(card, 'error');
    rerender(row(`ezimg://localhost/${'d22c'.repeat(8)}`));
    settle(card, 'load');
    expect(shows(card)).toBe('picture');
  });

  it('never loads a picture from the network', () => {
    const remote = [
      'https://i.ytimg.com/vi/video-a/hqdefault.jpg',
      'http://ezimg.localhost.example.org/' + 'c11b'.repeat(8),
      'ezimg://localhost/../../etc/passwd',
    ];
    const { container } = cards({ clips: remote.map((image, i) => clip(`${i}`, { image })) });
    expect(container.querySelectorAll('.nthumb')).toHaveLength(3);
    expect(container.querySelector('.clip-pic')).toBeNull();
  });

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

  it('does not guess team art from a title when the clip has no linked game', () => {
    const { container } = cards({
      clips: [clip('c', { title: 'Coldwater Tech highlights' })],
      games: [game('g1')],
    });
    expect(container.querySelector('.nthumb')).toHaveAttribute('data-tier', 'generic');
  });

  it('filters to My teams and On the wall from the linked game', async () => {
    const fav = [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }];
    const other = game('g2', {
      away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null },
      home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null },
    });
    const { user } = cards({
      clips: [clip('a', { gameId: 'g1', title: 'Coldwater Tech highlights' }), clip('b', { gameId: 'g2' })],
      games: [game('g1'), other],
      favorites: fav,
      wallIds: ['g2'],
    });
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'My teams' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('listitem')).toHaveTextContent('Coldwater Tech highlights');
    await user.click(screen.getByRole('button', { name: 'On the wall' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('listitem')).toHaveTextContent('Clip b');
    await user.click(screen.getByRole('button', { name: 'My teams' }));
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('says when a clip filter matches nothing', async () => {
    const { user } = cards({
      clips: [clip('a', { gameId: 'g2' })],
      games: [
        game('g2', {
          away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null },
          home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null },
        }),
      ],
      favorites: [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }],
    });
    await user.click(screen.getByRole('button', { name: 'My teams' }));
    expect(screen.getByText('No clips for your teams.')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('says there are no clips yet and leads to the channels, or shows nothing', async () => {
    const { onSettings, user, unmount } = cards({ strip: 'empty', clips: [] });
    expect(screen.getByText(/No clips yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open News & clips' }));
    expect(onSettings).toHaveBeenCalledOnce();
    unmount();

    expect(cards({ strip: 'hidden', clips: [] }).container).toBeEmptyDOMElement();
  });
});
