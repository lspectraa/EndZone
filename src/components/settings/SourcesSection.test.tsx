import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { mockBridge } from '../../test/fixtures';
import type { SourceEntry, SourcePreview, SourcesState } from '../../types';
import { checkedAgo } from '../../lib/sourcesText';
import { failedForGame, rememberFailedSource, resetFailedSources } from '../../lib/failedSources';
import { SourcesSection } from './SourcesSection';

const NOW = 1_800_000_000_000;

function entry(id: string, rank: number, over: Partial<SourceEntry> = {}): SourceEntry {
  return {
    id,
    kind: 'playlist',
    kindLabel: 'Playlist',
    name: `Source ${id}`,
    enabled: true,
    rank,
    address: 'https://lists.example.com/a.m3u',
    host: 'lists.example.com',
    carries: '',
    status: 'working',
    reason: '',
    lastChecked: NOW - 2 * 60_000,
    channelCount: 12,
    hiddenCount: 0,
    skipped: 0,
    groups: [],
    catalogsOff: [],
    headers: [],
    version: '',
    ...over,
  };
}

function state(entries: SourceEntry[], extra: Partial<SourcesState> = {}): SourcesState {
  return { sources: [], tiles: [], entries, pins: [], pending: [], ...extra };
}

const LIST = state([
  entry('ent-1', 1, { name: 'Home lineup' }),
  entry('ent-2', 2, {
    kind: 'stream_link',
    kindLabel: 'Stream link',
    name: 'Saturday feed',
    host: 'relay.example.org',
    status: 'failing',
    reason: 'relay.example.org says there’s nothing at that address (404).',
  }),
  entry('ent-3', 3, {
    kind: 'tuner',
    kindLabel: 'Antenna tuner',
    name: 'Antenna tuner',
    enabled: false,
    status: 'paused',
  }),
]);

function open(initial: SourcesState = LIST) {
  const bridge = mockBridge();
  vi.mocked(bridge.listSources).mockResolvedValue(initial);
  const onOpenDelay = vi.fn();
  render(<SourcesSection bridge={bridge} total={9} onOpenDelay={onOpenDelay} now={() => NOW} />);
  return { bridge, onOpenDelay, user: userEvent.setup() };
}

describe('Settings › Sources', () => {
  it('lists the sources in rank order with status, one failing banner and the notices', async () => {
    open();
    const list = await screen.findByRole('list', { name: /in the order EndZone tries them/ });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.querySelector('.src-name b')?.textContent)).toEqual([
      'Home lineup',
      'Saturday feed',
      'Antenna tuner',
    ]);
    expect(within(rows[0]!).getByText('Working')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('checked 2 min ago')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Failing')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Paused')).toBeInTheDocument();
    expect(within(rows[2]!).getByRole('switch', { name: 'Use Antenna tuner' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    // One quiet banner for the failing source.
    expect(screen.getByText('Saturday feed isn’t working.')).toBeInTheDocument();
    expect(screen.queryByText(/Only add sources/)).toBeNull();
    expect(screen.queryByText(/never bypasses DRM/)).toBeNull();
    expect(screen.getByText(/Add only saves\. Nothing starts playing\./)).toBeInTheDocument();
    // No delay table here; the footer points to Stream delay.
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('button', { name: 'Settings → Stream delay' })).toBeInTheDocument();
    expect(screen.queryByText(/Add to tile/i)).toBeNull();
    expect(screen.queryByText(/Provider/)).toBeNull();
  });

  it('reorders with the Move up / Move down buttons', async () => {
    const { bridge, user } = open();
    vi.mocked(bridge.editSource).mockResolvedValue(LIST);
    await screen.findByRole('list', { name: /in the order/ });
    expect(screen.getByRole('button', { name: 'Move Home lineup up' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Move Saturday feed up' }));
    expect(bridge.editSource).toHaveBeenCalledWith('ent-2', { type: 'move', to: 0 });
    await user.click(screen.getByRole('button', { name: 'Move Home lineup down' }));
    expect(bridge.editSource).toHaveBeenCalledWith('ent-1', { type: 'move', to: 1 });
  });

  it('pauses and turns a source back on from its switch', async () => {
    const { bridge, user } = open();
    await user.click(await screen.findByRole('switch', { name: 'Use Home lineup' }));
    expect(bridge.editSource).toHaveBeenCalledWith('ent-1', { type: 'enable', on: false });
  });

  it('removes a source with a ten-second Undo toast', async () => {
    const { bridge, user } = open();
    vi.mocked(bridge.removeSourceEntry).mockResolvedValue(
      state([LIST.entries![0]!, LIST.entries![2]!], {
        pending: [{ entryId: 'ent-2', name: 'Saturday feed', channels: 1, expiresAt: NOW + 10_000 }],
      }),
    );
    vi.mocked(bridge.undoRemoveSource).mockResolvedValue(LIST);
    await user.click(await screen.findByRole('button', { name: 'Remove Saturday feed' }));
    expect(bridge.removeSourceEntry).toHaveBeenCalledWith('ent-2');
    const toast = await screen.findByText(/Removed/);
    expect(toast.closest('[role="status"]')).toHaveTextContent('Removed Saturday feed and its 1 channel.');
    expect(screen.getByText('10 s')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(bridge.undoRemoveSource).toHaveBeenCalledWith('ent-2');
    await waitFor(() => expect(screen.queryByText(/Removed/)).toBeNull());
    expect(screen.getByText('Saturday feed', { selector: 'b' })).toBeInTheDocument();
  });

  it('stops the Undo countdown once the window has passed (Dec 8 audit E10)', async () => {
    vi.useFakeTimers();
    try {
      let clock = NOW;
      const bridge = mockBridge();
      vi.mocked(bridge.listSources).mockResolvedValue(
        state([LIST.entries![0]!], {
          pending: [{ entryId: 'ent-2', name: 'Saturday feed', channels: 1, expiresAt: NOW + 10_000 }],
        }),
      );
      render(<SourcesSection bridge={bridge} total={9} now={() => clock} />);
      // The toast can paint before the countdown interval is scheduled.
      await vi.waitFor(() => {
        expect(screen.getByText(/Removed/)).toBeInTheDocument();
        expect(vi.getTimerCount()).toBeGreaterThan(0);
      });
      clock = NOW + 11_000;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(screen.queryByText(/Removed/)).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pastes playlist text and shows a preview before anything is saved', async () => {
    const { bridge, user } = open(state([]));
    const preview: SourcePreview = {
      kind: 'm3u_text',
      address: '',
      host: '',
      name: 'Pasted playlist',
      checks: [
        { ok: true, text: '3 channels in 2 groups' },
        { ok: false, text: '1 line skipped (no usable address)' },
      ],
      playlist: {
        channels: 3,
        skipped: 1,
        protected: 0,
        groups: [
          { name: 'Sports', count: 2 },
          { name: 'News', count: 1 },
        ],
        first: ['Example Sports 1', 'Example Sports 2', 'Example News'],
      },
      problem: null,
      addon: null,
    };
    vi.mocked(bridge.detectSource).mockResolvedValue(preview);
    // Empty state: drop zone and the four cards.
    expect(await screen.findByText('No sources yet')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'What you can add' })).getAllByRole('listitem'),
    ).toHaveLength(4);
    const box = screen.getByRole('textbox', { name: /Paste a link/ });
    await user.click(box);
    await user.paste(
      '#EXTM3U\n#EXTINF:-1 group-title="Sports",Example Sports 1\nhttps://a.example.com/1.m3u8',
    );
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(bridge.detectSource).toHaveBeenCalled();
    expect(bridge.saveSource).not.toHaveBeenCalled();
    const region = await screen.findByRole('region', { name: 'Preview' });
    expect(within(region).getByText('It’s a playlist')).toBeInTheDocument();
    expect(within(region).getByText('1 line skipped (no usable address)')).toBeInTheDocument();
    expect(within(region).getByText('Example News')).toBeInTheDocument();
    // Switch a group off in the preview, then save.
    await user.click(within(region).getByRole('switch', { name: 'Keep News' }));
    await user.click(within(region).getByRole('button', { name: 'Save 2 channels' }));
    expect(bridge.saveSource).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'm3u_text',
        name: 'Pasted playlist',
        groupsOff: ['News'],
        force: false,
      }),
    );
  });

  it('explains a bad paste and offers Save anyway or pick the type', async () => {
    const { bridge, user } = open(state([]));
    vi.mocked(bridge.detectSource).mockResolvedValue({
      kind: 'unknown',
      address: '',
      host: '',
      name: '',
      checks: [],
      playlist: null,
      problem: {
        reason: 'That doesn’t look like a link or a playlist.',
        nextStep: 'Paste the full address starting with http:// or https://, or drop a .m3u file.',
      },
      addon: null,
    });
    await user.type(await screen.findByRole('textbox', { name: /Paste a link/ }), 'hello there{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('That doesn’t look like a link or a playlist.');
    expect(alert).toHaveTextContent('Paste the full address');
    expect(within(alert).queryByRole('button', { name: 'Save anyway' })).toBeNull();
    await user.click(within(alert).getByRole('button', { name: 'Stream link' }));
    expect(bridge.detectSource).toHaveBeenLastCalledWith('hello there', null, 'stream_link');

    vi.mocked(bridge.detectSource).mockResolvedValue({
      kind: 'playlist_url',
      address: 'https://lists.example.com/a.m3u',
      host: 'lists.example.com',
      name: 'lists.example.com',
      checks: [],
      playlist: null,
      problem: { reason: 'lists.example.com didn’t answer.', nextStep: 'Try again later.' },
      addon: null,
    });
    await user.click(within(alert).getByRole('button', { name: 'Playlist link' }));
    await user.click(await screen.findByRole('button', { name: 'Save anyway' }));
    expect(bridge.saveSource).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'playlist_url',
        force: true,
        failedReason: expect.stringContaining('didn’t answer'),
      }),
    );
  });

  it('reads a dropped .m3u file', async () => {
    const { bridge } = open(state([]));
    vi.mocked(bridge.detectSource).mockResolvedValue({
      kind: 'unknown',
      address: '',
      host: '',
      name: '',
      checks: [],
      playlist: null,
      problem: { reason: 'x', nextStep: 'y' },
      addon: null,
    });
    await screen.findByText('No sources yet');
    const zone = screen.getByRole('textbox', { name: /Paste a link/ }).closest('.src-add')!;
    const file = new File(['#EXTM3U\n'], 'list.m3u', { type: 'audio/x-mpegurl' });
    const drop = new Event('drop', { bubbles: true }) as Event & { dataTransfer: unknown };
    drop.dataTransfer = { files: [file], getData: () => '' };
    zone.dispatchEvent(drop);
    await waitFor(() => expect(bridge.detectSource).toHaveBeenCalledWith('#EXTM3U\n', 'list.m3u', null));
  });

  it('finds streams, tests one and pins it; a paused source offers Turn on', async () => {
    const { bridge, user } = open();
    vi.mocked(bridge.findStreams).mockResolvedValue([
      {
        sourceId: 'src-1',
        entryId: 'ent-1',
        entryName: 'Home lineup',
        entryKind: 'playlist',
        entryEnabled: true,
        label: 'Example Sports 1',
        gameId: 'g2',
        game: 'Coldwater Tech at Ironwood State',
        reason: 'Channel matches the game’s broadcast (Example Sports 1)',
        pinned: false,
      },
      {
        sourceId: 'src-9',
        entryId: 'ent-3',
        entryName: 'Antenna tuner',
        entryKind: 'tuner',
        entryEnabled: false,
        label: 'EXMP 4.1',
        gameId: 'g2',
        game: 'Coldwater Tech at Ironwood State',
        reason: 'Title names Coldwater Tech and Ironwood State',
        pinned: false,
      },
    ]);
    vi.mocked(bridge.testStream).mockResolvedValue({
      ok: false,
      reason: 'live.example.com didn’t answer.',
      nextStep: 'Try again.',
    });
    await user.click(await screen.findByRole('button', { name: 'Find streams' }));
    expect(screen.getByText('This only checks streams. To watch a game, go to Live.')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: /Find streams/ }), 'coldwater{Enter}');
    expect(bridge.findStreams).toHaveBeenCalledWith('coldwater');
    expect(await screen.findAllByText(/from/, { selector: 'span' })).toHaveLength(2);
    expect(screen.getByText(/Channel matches the game’s broadcast/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Test Example Sports 1' }));
    expect(bridge.testStream).toHaveBeenCalledWith({ sourceId: 'src-1' });
    expect(await screen.findByText(/Fails · live\.example\.com didn’t answer\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '★ Pin Example Sports 1' }));
    expect(bridge.pinStream).toHaveBeenCalledWith('g2', 'src-1');
    expect(screen.getByText('Source is paused')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Turn on Antenna tuner' }));
    expect(bridge.editSource).toHaveBeenCalledWith('ent-3', { type: 'enable', on: true });
  });

  it('opens a playlist manage view with channels to search, hide and rename', async () => {
    const { bridge, user } = open();
    vi.mocked(bridge.editSource).mockResolvedValue(LIST);
    vi.mocked(bridge.refreshSource).mockResolvedValue(LIST);
    vi.mocked(bridge.listChannels).mockResolvedValue([
      {
        id: 'src-1',
        name: 'Example Sports 1',
        group: 'Sports',
        hidden: false,
        groupOff: false,
        host: 'cdn.example.com',
      },
      {
        id: 'src-2',
        name: 'Example News',
        group: 'News',
        hidden: false,
        groupOff: false,
        host: 'cdn.example.com',
      },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Manage Home lineup' }));
    expect(screen.getByRole('button', { name: '← All sources' })).toBeInTheDocument();
    expect(await screen.findByText('Example News')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select Example News' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide' }));
    expect(bridge.editSource).toHaveBeenCalledWith('ent-1', {
      type: 'hide_channels',
      ids: ['src-2'],
      hidden: true,
    });
    await user.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(bridge.refreshSource).toHaveBeenCalledWith('ent-1');
    // Each channel can be tested without putting it on a tile.
    await user.click(screen.getByRole('button', { name: 'Test Example News' }));
    expect(bridge.testStream).toHaveBeenCalledWith({ sourceId: 'src-2' });
    expect(await screen.findByText('Answers')).toBeInTheDocument();
  });

  it('lists an add-on’s channels under its manage view, without Refresh now', async () => {
    const { bridge, user } = open(
      state([
        entry('ent-4', 1, {
          kind: 'addon',
          kindLabel: 'Add-on',
          name: 'Example Events add-on',
          address: 'https://addon.example.org/manifest.json',
          channelCount: 1,
        }),
      ]),
    );
    vi.mocked(bridge.addonDetails).mockResolvedValue({
      name: 'Example Events',
      version: '1.4.0',
      supportsLive: true,
      hasStreams: true,
      catalogs: [],
      configureUrl: 'https://addon.example.org/configure',
      update: null,
    });
    vi.mocked(bridge.listChannels).mockResolvedValue([
      {
        id: 'src-7',
        name: 'Example Event 1',
        group: '',
        hidden: false,
        groupOff: false,
        host: 'cdn.example.com',
      },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Manage Example Events add-on' }));
    expect(await screen.findByText('Example Event 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh now' })).toBeNull();
  });

  it('says how long ago a source was checked', () => {
    expect(checkedAgo(null, NOW)).toBe('not checked yet');
    expect(checkedAgo(NOW - 10_000, NOW)).toBe('checked just now');
    expect(checkedAgo(NOW - 5 * 60_000, NOW)).toBe('checked 5 min ago');
    expect(checkedAgo(NOW - 3 * 3_600_000, NOW)).toBe('checked 3 hr ago');
  });

  it('forgets a game failure when that source passes Check (ez-061)', async () => {
    resetFailedSources();
    rememberFailedSource('g1', 'src-1', 'https://cdn.example.org/live.m3u8');
    const { bridge, user } = open();
    vi.mocked(bridge.checkSource).mockResolvedValue(LIST);
    vi.mocked(bridge.listChannels).mockResolvedValue([
      { id: 'src-1', name: 'Example Sports 1', group: '', hidden: false, groupOff: false, host: 'cdn.example.org' },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Check Home lineup now' }));
    expect(bridge.checkSource).toHaveBeenCalledWith('ent-1');
    expect(bridge.listChannels).toHaveBeenCalledWith('ent-1');
    expect(failedForGame('g1', 'src-1', 'https://cdn.example.org/live.m3u8')).toBe(false);
    resetFailedSources();
  });

  it('does not forget an unrelated stream that only shares a CDN host (ez-061)', async () => {
    resetFailedSources();
    rememberFailedSource('g1', 'src-1', 'https://cdn.example.org/live.m3u8');
    rememberFailedSource('g1', 'src-2', 'https://cdn.example.org/other.m3u8');
    const { bridge, user } = open();
    vi.mocked(bridge.checkSource).mockResolvedValue(LIST);
    vi.mocked(bridge.listChannels).mockResolvedValue([
      { id: 'src-1', name: 'Example Sports 1', group: '', hidden: false, groupOff: false, host: 'cdn.example.org' },
    ]);
    await user.click(await screen.findByRole('button', { name: 'Check Home lineup now' }));
    expect(failedForGame('g1', 'src-1', 'https://cdn.example.org/live.m3u8')).toBe(false);
    expect(failedForGame('g1', 'src-2', 'https://cdn.example.org/other.m3u8')).toBe(true);
    resetFailedSources();
  });
});
