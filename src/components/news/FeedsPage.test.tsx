import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../bridge';
import { mockBridge } from '../../test/fixtures';
import type { FeedCheck, FeedStatusView, NewsFeedPref, NewsItem, Settings } from '../../types';
import { AddFeed } from './AddFeed';
import { FeedsPage } from './FeedsPage';

function preview(headline: string): NewsItem {
  return {
    id: headline,
    feedId: 'x',
    source: 'Example',
    builtin: false,
    headline,
    teaser: null,
    author: null,
    categories: [],
    via: null,
    at: 1_000,
    atFromFeed: true,
    firstSeen: 1_000,
    url: 'https://example.org/story',
    image: null,
    sport: null,
    teams: [],
    gameId: null,
    alsoIn: [],
  };
}

function check(over: Partial<FeedCheck> = {}): FeedCheck {
  return {
    kind: 'rss',
    title: 'Campus wire',
    items: 4,
    newestAt: 1_000,
    withImages: 2,
    withoutLink: 1,
    inferredSport: null,
    preview: [preview('First story'), preview('Second story'), preview('Third story'), preview('Fourth')],
    alternates: [],
    ...over,
  };
}

const userFeed: NewsFeedPref = {
  id: 'user-1',
  label: 'Campus wire',
  url: 'https://example.org/rss',
  enabled: true,
  builtin: false,
};

function settings(feeds: NewsFeedPref[]): Settings {
  return { ...DEFAULT_SETTINGS, newsFeeds: feeds };
}

describe('AddFeed', () => {
  it('F2 checklist, name, sport, team and preview from checkFeed', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<AddFeed now={61_000} check={async () => check()} onSave={onSave} onCancel={vi.fn()} />);
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Address opens example.org/)).toBeInTheDocument();
    expect(screen.getByText(/4 stories found/)).toBeInTheDocument();
    expect(screen.getByText('2 have pictures')).toBeInTheDocument();
    expect(screen.getByText(/No sport in the feed, pick one/)).toBeInTheDocument();
    expect(screen.getByText(/1 have no link, skipped/)).toBeInTheDocument();
    expect(screen.getByLabelText('First 3 stories').querySelectorAll('li')).toHaveLength(3);
    await user.clear(screen.getByRole('textbox', { name: 'Name it' }));
    await user.type(screen.getByRole('textbox', { name: 'Name it' }), 'My campus');
    await user.click(screen.getByRole('radio', { name: 'NCAA Football' }));
    await user.type(screen.getByRole('textbox', { name: 'Team' }), 'Cedar');
    await user.click(screen.getByRole('button', { name: 'Add feed' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'My campus',
        sport: 'college_football',
        team: 'Cedar',
        builtin: false,
      }),
    );
    // The form empties, so a second click can't add the same feed again.
    expect(screen.queryByRole('button', { name: 'Add feed' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Feed address' })).toHaveValue('');
  });

  it('Cancel clears the checked feed', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<AddFeed now={0} check={async () => check()} onSave={vi.fn()} onCancel={onCancel} />);
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(screen.queryByText(/Address opens/)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Feed address' })).toHaveValue('');
  });

  it('F3 reason per kind and Use this alternate', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    render(
      <AddFeed
        now={0}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        check={async (url) => {
          seen.push(url);
          if (url.includes('real.xml')) return check({ kind: 'rss', title: 'Real' });
          return check({
            kind: 'html',
            title: '',
            items: 0,
            preview: [],
            alternates: ['https://example.org/real.xml'],
          });
        }}
      />,
    );
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/page');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/That link opens a web page, not a feed/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this' }));
    expect(seen.at(-1)).toBe('https://example.org/real.xml');
    expect(await screen.findByText(/Address opens example.org/)).toBeInTheDocument();
  });

  it('editing the address drops the old check (Dec 10 audit E15)', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<AddFeed now={0} check={async () => check()} onSave={onSave} onCancel={vi.fn()} />);
    const address = screen.getByRole('textbox', { name: 'Feed address' });
    await user.type(address, 'https://example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('button', { name: 'Add feed' })).toBeInTheDocument();
    await user.type(address, '2');
    expect(screen.queryByRole('button', { name: 'Add feed' })).toBeNull();
    expect(screen.queryByText(/Address opens/)).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('an error status is not "didn\'t answer" (Dec 10 audit E15)', async () => {
    const user = userEvent.setup();
    render(
      <AddFeed
        now={0}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        check={async () => check({ kind: 'http_error', items: 0, preview: [] })}
      />,
    );
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/404');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/example.org answered with an error/)).toBeInTheDocument();
    expect(screen.queryByText(/didn't answer/)).toBeNull();
  });

  it('Save anyway saves a failing feed', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <AddFeed
        now={0}
        onSave={onSave}
        onCancel={vi.fn()}
        check={async () => check({ kind: 'unreachable', items: 0, preview: [] })}
      />,
    );
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/gone');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/example.org didn't answer/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save anyway' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://example.org/gone', enabled: true }),
    );
  });
});

describe('FeedsPage', () => {
  it('toggles, reorders, removes user feeds only', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const onChange = vi.fn();
    const feeds = [{ ...DEFAULT_SETTINGS.newsFeeds[0]!, enabled: true }, userFeed];
    render(
      <FeedsPage bridge={bridge} settings={settings(feeds)} now={0} onChange={onChange} onBack={vi.fn()} />,
    );
    await user.click(screen.getByRole('switch', { name: /ESPN College Football/ }));
    expect(onChange).toHaveBeenCalled();
    const toggled = onChange.mock.calls.at(-1)![0] as Settings;
    expect(toggled.newsFeeds.find((f) => f.id === 'espn-ncf')?.enabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Actions for ESPN College Football' }));
    expect(
      within(screen.getByRole('listitem', { name: /ESPN College Football/ })).queryByRole('menuitem', {
        name: 'Remove',
      }),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for ESPN College Football' }));

    await user.click(screen.getByRole('button', { name: 'Actions for Campus wire' }));
    await user.click(screen.getByRole('menuitem', { name: 'Move up' }));
    const moved = onChange.mock.calls.at(-1)![0] as Settings;
    expect(moved.newsFeeds[0]?.id).toBe('user-1');
    await user.click(screen.getByRole('menuitem', { name: 'Remove' }));
    const removed = onChange.mock.calls.at(-1)![0] as Settings;
    expect(removed.newsFeeds.some((f) => f.id === 'user-1')).toBe(false);
    expect(removed.newsFeeds.some((f) => f.id === 'espn-ncf')).toBe(true);
  });

  it('does not add a feed that is already in the list, and says so visibly', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    function Harness() {
      const [current, setCurrent] = useState(settings([]));
      return <FeedsPage bridge={bridge} settings={current} now={0} onChange={setCurrent} onBack={vi.fn()} />;
    }
    render(<Harness />);
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(await screen.findByRole('button', { name: 'Add feed' }));
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1);
    expect(bridge.checkFeed).toHaveBeenCalledTimes(1);

    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    const notice = await screen.findByRole('status');
    expect(notice).toBeVisible();
    expect(notice).not.toHaveClass('sr-only');
    expect(notice).toHaveTextContent('My feed is already in your feeds at that address');
    expect(screen.queryByRole('button', { name: 'Add feed' })).toBeNull();
    expect(bridge.checkFeed).toHaveBeenCalledTimes(1);
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('switch', { name: /My feed/ })).toHaveLength(1);

    // Editing the address clears it.
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), '2');
    expect(screen.queryByText(/already in your feeds/)).toBeNull();
  });

  it('a saved feed matches by address, not by id (the core makes its own ids)', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    // As the shell stores it: the core's `u-…` id, not the one Add feed made.
    const stored: NewsFeedPref = { ...userFeed, id: 'u-0123456789ab' };
    render(
      <FeedsPage bridge={bridge} settings={settings([stored])} now={0} onChange={vi.fn()} onBack={vi.fn()} />,
    );
    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://www.example.org/rss/');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Campus wire is already in your feeds/)).toBeVisible();
    expect(bridge.checkFeed).not.toHaveBeenCalled();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('Alt+arrow reorder announces the position', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const feeds = [DEFAULT_SETTINGS.newsFeeds[0]!, userFeed];
    render(
      <FeedsPage bridge={bridge} settings={settings(feeds)} now={0} onChange={vi.fn()} onBack={vi.fn()} />,
    );
    screen.getByRole('listitem', { name: /ESPN College Football/ }).focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(await screen.findByText('Moved to 2 of 2')).toBeInTheDocument();
  });

  it('⋯ › Rename saves the new name on the feed; built-ins have no Rename', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const onChange = vi.fn();
    const feeds = [DEFAULT_SETTINGS.newsFeeds[0]!, userFeed];
    render(
      <FeedsPage bridge={bridge} settings={settings(feeds)} now={0} onChange={onChange} onBack={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: 'Actions for ESPN College Football' }));
    expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Sport and team' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for ESPN College Football' }));

    await user.click(screen.getByRole('button', { name: 'Actions for Campus wire' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const form = screen.getByRole('form', { name: 'Rename Campus wire' });
    const input = within(form).getByRole('textbox', { name: 'Feed name' });
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, '  Hardcourt Notes ');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({
      newsFeeds: [feeds[0], { ...userFeed, label: 'Hardcourt Notes' }],
    });
    const saved = onChange.mock.calls.at(-1)![0] as Settings;
    expect(saved.newsFeeds.find((f) => f.id === 'user-1')?.label).toBe('Hardcourt Notes');
    expect(screen.queryByRole('form', { name: 'Rename Campus wire' })).toBeNull();

    // Escape cancels without saving.
    const calls = vi.mocked(bridge.saveSettings).mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Actions for Campus wire' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Rename Campus wire' })).toBeNull();
    expect(bridge.saveSettings).toHaveBeenCalledTimes(calls);
  });

  it('⋯ › Sport and team tags the feed, and Any clears the sport', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const tagged = { ...userFeed, sport: 'college_football' as const, team: 'cedar' };
    render(
      <FeedsPage bridge={bridge} settings={settings([tagged])} now={0} onChange={vi.fn()} onBack={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: 'Actions for Campus wire' }));
    await user.click(screen.getByRole('menuitem', { name: 'Sport and team' }));
    const form = screen.getByRole('form', { name: 'Sport and team for Campus wire' });
    // The visible "Sport" caption names the choices, like the Team label names its box.
    expect(within(form).getByText('Sport')).toBeVisible();
    expect(within(form).getByRole('radiogroup', { name: 'Sport' })).toBeInTheDocument();
    expect(within(form).getByRole('radio', { name: 'NCAA Football' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(within(form).getByRole('textbox', { name: 'Team' })).toHaveValue('cedar');
    await user.click(within(form).getByRole('radio', { name: 'NBA' }));
    await user.clear(within(form).getByRole('textbox', { name: 'Team' }));
    await user.type(within(form).getByRole('textbox', { name: 'Team' }), 'texas');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({
      newsFeeds: [{ ...tagged, sport: 'basketball', team: 'texas' }],
    });

    await user.click(screen.getByRole('button', { name: 'Actions for Campus wire' }));
    await user.click(screen.getByRole('menuitem', { name: 'Sport and team' }));
    const again = screen.getByRole('form', { name: 'Sport and team for Campus wire' });
    await user.click(within(again).getByRole('radio', { name: 'Any' }));
    await user.clear(within(again).getByRole('textbox', { name: 'Team' }));
    await user.click(within(again).getByRole('button', { name: 'Save' }));
    const last = vi.mocked(bridge.saveSettings).mock.calls.at(-1)![0];
    expect(last.newsFeeds?.[0]?.sport).toBeUndefined();
    expect(last.newsFeeds?.[0]?.team).toBeUndefined();
  });

  it('the drag handle is labelled, drops reorder, and ↑/↓ on it moves the row', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const feeds = [DEFAULT_SETTINGS.newsFeeds[0]!, DEFAULT_SETTINGS.newsFeeds[1]!, userFeed];
    render(
      <FeedsPage bridge={bridge} settings={settings(feeds)} now={0} onChange={vi.fn()} onBack={vi.fn()} />,
    );
    const grip = screen.getByRole('button', { name: 'Reorder Campus wire: drag, or press up or down' });
    expect(grip).toHaveAttribute('draggable', 'true');
    fireEvent.dragStart(grip, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } });
    fireEvent.dragOver(screen.getByRole('listitem', { name: /ESPN College Football/ }));
    fireEvent.drop(screen.getByRole('listitem', { name: /ESPN College Football/ }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsFeeds: [userFeed, feeds[0], feeds[1]] });
    expect(await screen.findByText('Moved to 1 of 3')).toBeInTheDocument();

    grip.focus();
    await user.keyboard('{ArrowUp}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsFeeds: [feeds[0], userFeed, feeds[1]] });
    expect(await screen.findByText('Moved to 2 of 3')).toBeInTheDocument();
  });

  it('failing banner focuses the row', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const status: FeedStatusView = {
      id: 'espn-ncf',
      label: 'ESPN College Football',
      host: 'www.espn.com',
      builtin: true,
      enabled: true,
      sport: 'college_football',
      team: null,
      order: 0,
      state: 'failing',
      reason: "www.espn.com didn't answer",
      lastOkAt: null,
      items: 0,
      hasImages: false,
    };
    vi.mocked(bridge.getFeeds).mockResolvedValue([status]);
    render(
      <FeedsPage
        bridge={bridge}
        settings={settings([DEFAULT_SETTINGS.newsFeeds[0]!])}
        now={0}
        onChange={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Fix it' }));
    expect(document.getElementById('feed-row-espn-ncf')).toHaveFocus();
  });

  it('each row says how its feed is doing', async () => {
    const bridge = mockBridge();
    const status: FeedStatusView = {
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
      lastOkAt: 0,
      items: 38,
      hasImages: false,
    };
    vi.mocked(bridge.getFeeds).mockResolvedValue([status]);
    render(
      <FeedsPage
        bridge={bridge}
        settings={settings([DEFAULT_SETTINGS.newsFeeds[0]!])}
        now={4 * 60_000}
        onChange={vi.fn()}
        onBack={vi.fn()}
      />,
    );
    const row = document.getElementById('feed-row-espn-ncf') as HTMLElement;
    expect(await within(row).findByText('Working · checked 4 min ago · 38 stories')).toBeInTheDocument();
    expect(within(row).getByText('Built in · NCAA Football')).toBeInTheDocument();
    expect(within(row).getByText('www.espn.com · text only')).toBeInTheDocument();
  });

  it('refetches feed status when the news revision moves', async () => {
    const bridge = mockBridge();
    const feeds = [DEFAULT_SETTINGS.newsFeeds[0]!];
    const props = { bridge, settings: settings(feeds), now: 0, onChange: vi.fn(), onBack: vi.fn() };
    const { rerender } = render(<FeedsPage {...props} newsRev={1} />);
    await vi.waitFor(() => expect(bridge.getFeeds).toHaveBeenCalledTimes(1));
    rerender(<FeedsPage {...props} newsRev={1} />);
    rerender(<FeedsPage {...props} newsRev={2} />);
    await vi.waitFor(() => expect(bridge.getFeeds).toHaveBeenCalledTimes(2));
  });

  it('footer notice and Where stories show switches', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const onChange = vi.fn();
    render(
      <FeedsPage
        bridge={bridge}
        settings={settings(DEFAULT_SETTINGS.newsFeeds)}
        now={0}
        onChange={onChange}
        onBack={vi.fn()}
      />,
    );
    expect(screen.getByText(/Only add feeds you're allowed to use/)).toBeInTheDocument();
    expect(screen.getByText(/never shows article text/)).toBeInTheDocument();
    expect(
      screen.getByText(/A section on Live, and the Live page when nothing is in play/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Headlines on Live' }));
    expect(onChange).toHaveBeenCalled();
    const saved = onChange.mock.calls.at(-1)![0] as Settings;
    expect(saved.newsOnLive).toBe(false);
    await user.click(screen.getByRole('switch', { name: 'Fill spare multiview tiles' }));
  });
});
