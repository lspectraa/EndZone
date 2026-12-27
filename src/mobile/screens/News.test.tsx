import { act, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { NewsFeedPref, NewsPage } from '../../types';
import { publishNewsArt } from '../../lib/newsArtStore';
import { clip, PICTURE, picture, settle, shows } from '../../test/clips';
import { game, mockBridge, snapshot } from '../../test/fixtures';
import type { NewsView } from '../../types';
import { News } from './News';

/** The Filters sheet, opened from the top bar. */
async function openFilters(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: /^Filters/ }));
  return within(screen.getByRole('dialog', { name: 'Filters' }));
}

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
    expect(screen.getByRole('button', { name: 'My teams' })).toBeInTheDocument();
    expect(screen.getByText('YOUR TEAM')).toBeInTheDocument();
    expect(screen.getByText('ON NOW')).toBeInTheDocument();
    expect(screen.getByText('+2 sources')).toBeInTheDocument();
    expect(screen.queryByText('This teaser stays off the phone card')).not.toBeInTheDocument();
    expect(screen.getByText(/feed needs attention/)).toBeInTheDocument();
    const publisher = within((await openFilters(user)).getByRole('group', { name: 'Publisher' }));
    expect(publisher.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All',
      'ESPN',
      'Yahoo',
      'Added by you',
    ]);
    await user.click(publisher.getByRole('button', { name: 'Added by you' }));
    expect(screen.getByText('A note I added')).toBeInTheDocument();
    expect(screen.queryByText('Walk-on throws for three scores')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Feeds' }));
    expect(onFeeds).toHaveBeenCalled();
  });

  it('the big story and the 140 px cards carry the B2 thumbnail, never the feed picture', async () => {
    const bridge = mockBridge();
    bridge.getNews = async () => ({
      items: [
        item({ image: 'ezimg://localhost/abc', headline: 'Star suspended two games' }),
        item({ id: 'n2', headline: 'Rangers top Devils 4-2', sport: 'hockey', at: 900 }),
        item({ id: 'n3', headline: 'Another story', at: 800 }),
      ],
      rev: 1,
      counts: { stories: 3, feedsOn: 1, forYourTeams: 0 },
      updatedAt: 1_000,
      failing: 0,
      stale: false,
    });
    render(
      <News bridge={bridge} now={61_000} games={[]} onOpen={() => undefined} onFeeds={() => undefined} />,
    );
    await screen.findByText('Star suspended two games');
    const thumbs = [...document.querySelectorAll<HTMLElement>(':is(.m-nlead, .m-ncard) .nthumb')];
    expect(thumbs.map((t) => t.dataset.w)).toEqual(['332', '140', '140']);
    expect(thumbs[0]?.querySelector('.nword')).toHaveTextContent('DISCIPLINE');
    expect(thumbs[1]?.querySelector('.nsport')).toHaveTextContent('NHL');
    expect(thumbs[1]?.dataset.look).not.toBe(thumbs[0]?.dataset.look);
    expect(thumbs[2]?.dataset.look).not.toBe(thumbs[1]?.dataset.look);
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
  });

  it('counts, the attention link, Feed status and the team filter', async () => {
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
    const onFeeds = vi.fn();
    const onFeedStatus = vi.fn();
    render(
      <News
        bridge={bridge}
        now={61_000}
        games={[]}
        feeds={FEEDS}
        favorites={[{ id: 'LSU', name: 'LSU Tigers', abbr: 'LSU', sport: 'college_football' }]}
        onOpen={() => undefined}
        onFeeds={onFeeds}
        onFeedStatus={onFeedStatus}
      />,
    );
    expect(await screen.findByText('Dawgs story')).toBeInTheDocument();
    const counts = document.querySelector('.m-news-counts') as HTMLElement;
    expect([...counts.children].map((c) => c.textContent)).toEqual([
      '2 stories',
      '2 feeds on',
      '1 for your teams',
    ]);

    await user.click(screen.getByRole('button', { name: /2 feeds need attention/ }));
    expect(onFeeds).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Feed status' }));
    expect(onFeedStatus).toHaveBeenCalledTimes(1);

    const teams = (await openFilters(user)).getByRole('group', { name: 'Team' });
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
    await user.click((await openFilters(user)).getByRole('button', { name: 'NCAA Football' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    const note = screen.getByText(/No stories match/);
    await user.click(within(note).getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Only hockey')).toBeInTheDocument();
  });

  it('headlines that can’t be read say why and can be tried again (ez-025)', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockRejectedValueOnce(new Error('The news file could not be read'));
    vi.mocked(bridge.getNews).mockResolvedValue(page([item()], { updatedAt: 1_000 }));
    render(<News bridge={bridge} now={61_000} games={[]} onOpen={() => undefined} onFeeds={vi.fn()} />);
    const note = await screen.findByText(/^Can't read the headlines\. The news file could not be read/);
    expect(screen.queryByText('Getting headlines…')).toBeNull();
    // Nothing has been read yet, so there is no time to show.
    expect(screen.queryByText(/^Updated/)).toBeNull();
    await user.click(within(note).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Walk-on throws for three scores')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('Updated 1 min ago')).toBeInTheDocument();
    // A later failure keeps the stories, and never says that none match.
    vi.mocked(bridge.getNews).mockRejectedValue(new Error('The news file could not be read'));
    await user.click((await openFilters(user)).getByRole('button', { name: 'NFL' }));
    expect(await screen.findByText(/^Can't read the headlines/)).toBeInTheDocument();
    expect(screen.queryByText(/No stories match/)).toBeNull();
  });

  it('shows team names, never the numbers live scores use as ids (ez-025)', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const board = snapshot({
      games: [
        game('g1', {
          sport: 'pro_football',
          home: { id: '10', abbr: 'LKS', name: 'Lakeshire', color: '#123456', rank: null },
          away: { id: '20', abbr: 'EMB', name: 'Ember', color: '#654321', rank: null },
        }),
      ],
    });
    publishNewsArt(board);
    vi.mocked(bridge.getNews).mockResolvedValue(
      page([item({ sport: 'pro_football', teams: ['10', '99'], headline: 'Lakeshire wins' })]),
    );
    render(<News bridge={bridge} now={61_000} games={[]} onOpen={() => undefined} onFeeds={vi.fn()} />);
    const card = (await screen.findByText('Lakeshire wins')).closest('button') as HTMLElement;
    expect(card.querySelector('.m-ncard-s')).toHaveTextContent('LKS');
    // Team 99 is not on the board and not starred: it has no name, so it is left out.
    expect(card.querySelector('.m-ncard-s')?.textContent).not.toMatch(/\d{2}/);
    const picker = (await openFilters(user)).getByRole('combobox', { name: 'Any team' });
    const options = within(picker).getAllByRole('option');
    expect(options.map((o) => [o.getAttribute('value'), o.textContent])).toEqual([
      ['any', 'Any team'],
      ['10', 'LKS'],
    ]);
    act(() => publishNewsArt(null));
  });
});

/** Now, on a day with an hour or more behind it in every time zone. */
const NOON = new Date(2026, 9, 3, 12).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;

/** Five stories: four from today, one from yesterday. */
const DAY = [
  item({ id: 'a', headline: 'Lakeshire holds off Ember Ridge', at: NOON - 12 * MIN, alsoIn: [] }),
  item({ id: 'b', headline: 'Story B', at: NOON - 28 * MIN, yourTeam: false, onTile: null, alsoIn: [] }),
  item({ id: 'c', headline: 'Story C', at: NOON - HOUR, yourTeam: false, onTile: null, alsoIn: [] }),
  item({ id: 'd', headline: 'Story D', at: NOON - 2 * HOUR, yourTeam: false, onTile: null, alsoIn: [] }),
  item({ id: 'e', headline: 'Story E', at: NOON - 26 * HOUR, yourTeam: false, onTile: null, alsoIn: [] }),
];

/** The page, one word for each thing on it, top to bottom. */
const outline = () =>
  [...document.querySelectorAll('.m-nlead-h, .m-ncard-h, .m-shead h2')].map((el) =>
    el.closest('.m-nlead') ? `lead ${el.textContent}` : (el.firstChild?.textContent ?? ''),
  );

describe('mobile News, the redesign (ez-033)', () => {
  const open = (over: Partial<Parameters<typeof News>[0]> = {}, items = DAY) => {
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockImplementation(async (query) =>
      page(query?.myTeams ? items.filter((i) => i.yourTeam) : items),
    );
    const props = {
      bridge,
      now: NOON,
      games: [],
      clips: [clip('one'), clip('two')],
      strip: 'list' as const,
      onOpen: vi.fn(),
      onFeeds: vi.fn(),
      onPlayClip: vi.fn(),
      onClipSettings: vi.fn(),
      onFavorites: vi.fn(),
      onSettings: vi.fn(),
      ...over,
    };
    const view = render(<News {...props} />);
    return { user: userEvent.setup(), bridge, props, view };
  };
  const chip = (name: string) => within(rail()).getByRole('button', { name });
  const rail = () => screen.getByRole('region', { name: 'News pages' });

  it('one rail: Top stories, Clips, My teams and Feeds, with Filters and Settings over it', async () => {
    const { user, props } = open();
    await screen.findByText('Story B');
    expect(
      within(rail())
        .getAllByRole('button')
        .map((b) => [b.textContent, b.getAttribute('aria-pressed')]),
    ).toEqual([
      ['Top stories', 'true'],
      ['Clips', 'false'],
      ['My teams', 'false'],
      ['Feeds', 'false'],
    ]);
    expect(document.querySelectorAll('.m-chiprail')).toHaveLength(1);
    // The old rows of tabs and radio buttons are gone from the page.
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(props.onSettings).toHaveBeenCalled();
  });

  it('opens on a big story, two more, the clips, then the days', async () => {
    const { user, props } = open();
    await screen.findByText('Story B');
    expect(outline()).toEqual([
      'lead Lakeshire holds off Ember Ridge',
      'Story B',
      'Story C',
      'Clips',
      'Today',
      'Story D',
      'Yesterday',
      'Story E',
    ]);
    const lead = screen.getByRole('button', { name: /Lakeshire holds off/ });
    expect(lead).toHaveTextContent('Top story');
    expect(lead).toHaveTextContent('ESPN College Football · 12 min ago');
    expect(lead).toHaveTextContent('YOUR TEAM');
    expect(lead).toHaveTextContent('ON NOW');
    await user.click(lead);
    expect(props.onOpen).toHaveBeenCalledWith('a');
    await user.click(screen.getByRole('button', { name: /Play clip: Clip two/ }));
    expect(props.onPlayClip).toHaveBeenCalledWith('two');
  });

  it('filters News clips to My teams from the linked game', async () => {
    const { user } = open({
      games: [game('g1'), game('g2', { away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null }, home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null } })],
      favorites: [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }],
      clips: [clip('one', { gameId: 'g1', title: 'Coldwater Tech highlights' }), clip('two', { gameId: 'g2' })],
    });
    await screen.findByRole('button', { name: 'See all clips' });
    await user.click(
      within(screen.getByRole('group', { name: 'Clip filters' })).getByRole('button', { name: 'My teams' }),
    );
    expect(screen.getByRole('button', { name: /Coldwater Tech highlights/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Play clip: Clip two/ })).toBeNull();
  });

  it('without clips there is no Clips chip, and the first day is not parted', async () => {
    open({ clips: [], strip: 'hidden' });
    await screen.findByText('Story B');
    expect(within(rail()).queryByRole('button', { name: 'Clips' })).toBeNull();
    expect(outline()).toEqual([
      'lead Lakeshire holds off Ember Ridge',
      'Story B',
      'Story C',
      'Story D',
      'Yesterday',
      'Story E',
    ]);
  });

  it('See all opens the Clips list, where nothing but clips is on the page', async () => {
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'See all clips' }));
    expect(chip('Clips')).toHaveAttribute('aria-pressed', 'true');
    const list = screen.getByRole('region', { name: /Clips/ });
    expect(within(list).getAllByRole('button', { name: /^Play clip/ })).toHaveLength(2);
    expect(within(list).getByRole('group', { name: 'Clip filters' })).toBeInTheDocument();
    expect(list).toHaveTextContent('2 clips');
    expect(screen.queryByText('Story B')).toBeNull();
    // Sport, publisher and team are about stories.
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
    await user.click(chip('Top stories'));
    expect(await screen.findByText('Story B')).toBeInTheDocument();
  });

  it('clips show the video’s own picture, and the app’s art when there is none or it fails (ez-036)', async () => {
    const { user } = open({
      clips: [clip('one', { image: PICTURE }), clip('two', { image: PICTURE }), clip('three')],
    });
    const cards = () => screen.getAllByRole('button', { name: /^Play clip/ });
    await screen.findByRole('button', { name: 'See all clips' });
    // The row between the stories, then the list of all of them.
    for (const all of [false, true]) {
      if (all) await user.click(screen.getByRole('button', { name: 'See all clips' }));
      const [one, two, three] = cards();
      expect(picture(one!)).toHaveAttribute('src', PICTURE);
      expect(shows(one!)).toBe('art');
      settle(one!, 'load');
      settle(two!, 'error');
      expect([one!, two!, three!].map(shows)).toEqual(['picture', 'art', 'art']);
      expect(picture(two!)).toBeNull();
      expect(picture(three!)).toBeNull();
      for (const card of cards()) expect(card.querySelector('.nthumb')).not.toBeNull();
      expect(one).toHaveTextContent('0:48');
    }
  });

  it('a clip channel with no clips yet says so, and leads to its settings', async () => {
    const { user, props, view } = open({ clips: [], strip: 'empty' });
    await screen.findByText('Story B');
    expect(screen.queryByText(/No clips yet/)).toBeNull();
    await user.click(chip('Clips'));
    expect(screen.getByText(/No clips yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open News & clips' }));
    expect(props.onClipSettings).toHaveBeenCalled();
    // The last channel is turned off: the page goes back to the stories.
    view.rerender(<News {...props} strip="hidden" />);
    expect(await screen.findByText('Story B')).toBeInTheDocument();
    expect(chip('Top stories')).toHaveAttribute('aria-pressed', 'true');
  });

  it('My teams asks for those stories only, and helps when there are none', async () => {
    const { user, bridge } = open();
    await screen.findByText('Story B');
    await user.click(chip('My teams'));
    expect(vi.mocked(bridge.getNews).mock.lastCall?.[0]).toMatchObject({ myTeams: true });
    expect(outline()).toEqual(['lead Lakeshire holds off Ember Ridge']);
    expect(document.querySelector('.m-nlead')).not.toHaveTextContent('Top story');
  });

  it('My teams with no team starred opens Favorites; with one, it only waits', async () => {
    const others = DAY.filter((story) => !story.yourTeam);
    const { user, props, view } = open({}, others);
    await screen.findByText('Story B');
    await user.click(chip('My teams'));
    expect(screen.getByText(/Star a team, and its stories are listed here/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Favorites' }));
    expect(props.onFavorites).toHaveBeenCalled();
    view.rerender(
      <News
        {...props}
        favorites={[{ id: '1', name: 'Lakeshire', abbr: 'LKS', sport: 'college_football' }]}
      />,
    );
    expect(screen.getByText('No stories for your teams yet.')).toBeInTheDocument();
  });

  it('a filter shows as a chip over the stories that takes it off, and lights the Filters button', async () => {
    const { user } = open();
    await screen.findByText('Story B');
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument();
    const sheet = await openFilters(user);
    expect(sheet.getByRole('button', { name: 'Clear filters' })).toBeDisabled();
    await user.click(sheet.getByRole('button', { name: 'NCAA Football' }));
    await user.click(sheet.getByRole('button', { name: 'ESPN' }));
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters, 2 on' })).toBeInTheDocument();
    const on = within(screen.getByRole('group', { name: 'Filters that are on' }));
    expect(on.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Remove filter NCAA Football',
      'Remove filter ESPN',
    ]);
    await user.click(on.getByRole('button', { name: 'Remove filter ESPN' }));
    expect(screen.getByRole('button', { name: 'Filters, 1 on' })).toBeInTheDocument();
  });

  it('another list starts at its top', async () => {
    const scroller = document.createElement('div');
    scroller.className = 'm-page';
    document.body.append(scroller);
    const bridge = mockBridge();
    vi.mocked(bridge.getNews).mockResolvedValue(page(DAY));
    const view = render(<News bridge={bridge} now={NOON} games={[]} onOpen={vi.fn()} onFeeds={vi.fn()} />, {
      container: scroller,
    });
    await screen.findByText('Story B');
    scroller.scrollTop = 900;
    await userEvent.setup().click(chip('My teams'));
    expect(scroller.scrollTop).toBe(0);
    view.unmount();
    scroller.remove();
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
