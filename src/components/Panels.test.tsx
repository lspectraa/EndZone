import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { game, mockBridge, snapshot } from '../test/fixtures';
import { SettingsPanel } from './SettingsPanel';
import { SourcesPanel } from './SourcesPanel';

describe('SourcesPanel', () => {
  function open(prepare?: (bridge: ReturnType<typeof mockBridge>) => void) {
    const bridge = mockBridge();
    prepare?.(bridge);
    const onSourcesChanged = vi.fn();
    const onNudgeDelay = vi.fn();
    const onFollowPicture = vi.fn();
    const s = snapshot();
    render(
      <SourcesPanel
        bridge={bridge}
        mode="demo"
        tiles={s.tiles}
        games={s.games}
        onClose={vi.fn()}
        onNudgeDelay={onNudgeDelay}
        onFollowPicture={onFollowPicture}
        onSourcesChanged={onSourcesChanged}
      />,
    );
    return { bridge, onSourcesChanged, onNudgeDelay, onFollowPicture, user: userEvent.setup() };
  }

  it('ships empty, says so, and shows the authorization notice', async () => {
    open();
    const d = screen.getByRole('dialog', { name: 'Sources' });
    expect(
      within(d).getByText('EndZone ships with no sources. Everything here was added by you.'),
    ).toBeInTheDocument();
    expect(within(d).getByText('Only add sources you’re authorized to use.')).toBeInTheDocument();
    expect(await within(d).findByText(/No sources yet/)).toBeInTheDocument();
  });

  it('offers the three generic tabs', async () => {
    const { user } = open();
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['Stream URL', 'Add-on manifest', 'Local tuner']);
    await user.click(screen.getByRole('tab', { name: 'Add-on manifest' }));
    expect(screen.getByRole('tab', { name: 'Add-on manifest' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox', { name: /Add-on manifest URL/ })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Local tuner' }));
    expect(screen.getByRole('textbox', { name: /Antenna tuner/ })).toBeInTheDocument();
  });

  it('validates stream URLs before sending them to the shell', async () => {
    const { bridge, user, onSourcesChanged } = open();
    const input = screen.getByRole('textbox', { name: /Stream URL/ });
    await user.type(input, 'magnet:?xt=urn:btih:0');
    await user.click(screen.getByRole('button', { name: /Add to tile/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('Only http:// and https:// URLs are supported here');
    expect(bridge.addStreamUrl).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, 'https://stream.example.org/live/index.m3u8');
    await user.click(screen.getByRole('button', { name: /Add to tile/ }));
    await waitFor(() =>
      expect(bridge.addStreamUrl).toHaveBeenCalledWith('https://stream.example.org/live/index.m3u8', null),
    );
    expect(onSourcesChanged).toHaveBeenCalled();
    expect(await screen.findByText('HLS stream URL · stream.example.org')).toBeInTheDocument();
  });

  it('groups add-on channels by catalog and adds a source from the grid', async () => {
    const { bridge, user } = open();
    vi.mocked(bridge.readManifest).mockResolvedValue({
      name: 'Example Events',
      version: '1.0.0',
      supportsLive: true,
      hasStreams: true,
      catalogs: [
        { type: 'sport', id: 'example-live', name: 'Example live' },
        { type: 'sport', id: 'example-later', name: 'Example later' },
      ],
      handling: [{ text: 'Direct URL → built-in player', supported: true }],
      channels: [
        { id: 'ex:1', type: 'sport', name: 'Example game', catalog: 'Example live', role: 'game' },
        { id: 'ex:2', type: 'sport', name: 'Later game', catalog: 'Example later', role: 'game' },
      ],
    });
    vi.mocked(bridge.readChannelStreams).mockResolvedValue({
      accepted: [
        {
          label: 'Example feed',
          kind: { kind: 'stream_url', url: 'https://stream.example.org/a.m3u8', headers: [] },
          notWebReady: false,
          handledAs: 'Direct URL → built-in player',
        },
      ],
      ignored: [['Example leftover', 'no_source']],
    });
    vi.mocked(bridge.addAddonStream).mockResolvedValue({ sources: [], tiles: [] });
    await user.click(screen.getByRole('tab', { name: 'Add-on manifest' }));
    await user.type(
      screen.getByRole('textbox', { name: /Add-on manifest URL/ }),
      'https://addons.example.net/events/manifest.json',
    );
    await user.click(screen.getByRole('button', { name: 'Read manifest' }));
    expect(await screen.findByText('Example game')).toBeInTheDocument();
    expect(screen.queryByText('Later game')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Example live/ })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /Example later/ }));
    expect(await screen.findByText('Later game')).toBeInTheDocument();
    expect(screen.queryByText('Example game')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^All/ }));
    expect(screen.getByRole('heading', { name: 'Example live' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Example later' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Example game/ }));
    expect(await screen.findByText('Example feed')).toBeInTheDocument();
    expect(screen.getByText(/no source · ignored/)).toBeInTheDocument();
    expect(bridge.readChannelStreams).toHaveBeenCalledWith(
      'https://addons.example.net/events/manifest.json',
      'ex:1',
      'sport',
    );
    await user.click(screen.getByRole('button', { name: 'Add to tile 1' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Added' })).toBeDisabled());
    expect(bridge.addAddonStream).toHaveBeenCalledWith(
      'https://addons.example.net/events/manifest.json',
      'ex:1',
      'Example game',
      0,
      'sport',
    );
  });

  it('rejects manifest URLs that do not end in /manifest.json', async () => {
    const { bridge, user } = open();
    await user.click(screen.getByRole('tab', { name: 'Add-on manifest' }));
    await user.type(
      screen.getByRole('textbox', { name: /Add-on manifest URL/ }),
      'https://addons.example.net/x/',
    );
    await user.click(screen.getByRole('button', { name: 'Read manifest' }));
    expect(screen.getByRole('alert')).toHaveTextContent('end in /manifest.json');
    expect(bridge.readManifest).not.toHaveBeenCalled();
  });

  it('saves an add-on and reopens it from the list', async () => {
    const { bridge, user } = open((b) => {
      vi.mocked(b.getSettings).mockResolvedValue({
        ...DEFAULT_SETTINGS,
        savedAddons: [{ name: 'Example Events', url: 'https://addons.example.net/events/manifest.json' }],
      });
    });
    const manifest = {
      name: 'Example Events',
      version: '1.0.0',
      supportsLive: true,
      hasStreams: true,
      catalogs: [],
      handling: [],
      channels: [],
    };
    vi.mocked(bridge.readManifest).mockResolvedValue(manifest);
    await user.click(screen.getByRole('tab', { name: 'Add-on manifest' }));
    await user.click(await screen.findByRole('button', { name: 'Example Events' }));
    await waitFor(() =>
      expect(bridge.readManifest).toHaveBeenCalledWith('https://addons.example.net/events/manifest.json'),
    );
    expect(await screen.findByRole('button', { name: 'Saved' })).toBeDisabled();

    const url = screen.getByRole('textbox', { name: /Add-on manifest URL/ });
    await user.clear(url);
    await user.type(url, 'https://addons.example.net/later/manifest.json');
    vi.mocked(bridge.readManifest).mockResolvedValue({ ...manifest, name: 'Example Later' });
    await user.click(screen.getByRole('button', { name: 'Read manifest' }));
    expect(await screen.findByText(/Example Later/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save add-on' }));
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith({
        savedAddons: [
          { name: 'Example Later', url: 'https://addons.example.net/later/manifest.json' },
          { name: 'Example Events', url: 'https://addons.example.net/events/manifest.json' },
        ],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Remove Example Later' }));
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenLastCalledWith({
        savedAddons: [{ name: 'Example Events', url: 'https://addons.example.net/events/manifest.json' }],
      }),
    );
  });

  it('lists per-tile break detection and delay with −/+ controls', async () => {
    const { user, onNudgeDelay } = open();
    const table = screen.getByRole('table');
    expect(within(table).getAllByText('Data + scorebug').length).toBeGreaterThan(0);
    await user.click(within(table).getByRole('button', { name: 'More delay for tile 1' }));
    expect(onNudgeDelay).toHaveBeenCalledWith(0, 500);
    await user.click(within(table).getByRole('button', { name: 'More delay by 30 seconds for tile 1' }));
    expect(onNudgeDelay).toHaveBeenCalledWith(0, 30_000);
    expect(within(table).getByLabelText('Stream delay minutes for tile 1')).toBeInTheDocument();
    expect(within(table).getAllByText('waiting for a decoded picture').length).toBeGreaterThan(0);
  });

  it('holds a picture delay and can follow the picture again', async () => {
    const { user, onFollowPicture } = open();
    const table = screen.getByRole('table');
    await user.click(within(table).getByRole('button', { name: 'Hold delay for tile 1' }));
    expect(onFollowPicture).toHaveBeenCalledWith(0, false);
  });

  it('keeps the authorized-sources notice and has no account-import control', () => {
    open();
    expect(screen.getByText(/Only add sources you’re authorized to use/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Import add-ons from an account/ })).not.toBeInTheDocument();
  });
});

describe('SettingsPanel', () => {
  function open(settings = DEFAULT_SETTINGS, extra: Partial<Parameters<typeof SettingsPanel>[0]> = {}) {
    const bridge = mockBridge(snapshot(), settings);
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(
      <SettingsPanel bridge={bridge} settings={settings} onChange={onChange} onClose={onClose} {...extra} />,
    );
    return { bridge, onChange, onClose, user: userEvent.setup() };
  }
  const tab = (name: string) => screen.getByRole('tab', { name });

  it('is a full-screen dialog with eight sections in a vertical tablist', () => {
    open();
    const d = screen.getByRole('dialog', { name: 'Settings' });
    expect(d).toHaveClass('set-screen');
    const list = within(d).getByRole('tablist', { name: 'Settings sections' });
    expect(list).toHaveAttribute('aria-orientation', 'vertical');
    expect(
      within(list)
        .getAllByRole('tab')
        .map((t) => t.textContent?.replace(/^\d+/, '')),
    ).toEqual([
      expect.stringMatching(/^Data/),
      expect.stringMatching(/^Favorites/),
      expect.stringMatching(/^Director/),
      expect.stringMatching(/^Baseball/),
      expect.stringMatching(/^Breaks & display/),
      expect.stringMatching(/^Stream delay/),
      expect.stringMatching(/^News & clips/),
      expect.stringMatching(/^Timing/),
    ]);
    expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Data')).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Data' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Data' })).toBeInTheDocument();
  });

  it('moves between sections with the arrow keys, Home and End', async () => {
    const { user } = open();
    await user.keyboard('{ArrowDown}');
    expect(tab('Favorites')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Favorites')).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Favorites' })).toBeInTheDocument();
    await user.keyboard('{End}');
    expect(tab('Timing')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(tab('Data')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(tab('Timing')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Home}');
    expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
  });

  it('closes on Esc and from the back button, and traps Tab inside', async () => {
    const { user, onClose } = open();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'On now Esc, close settings' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    const d = screen.getByRole('dialog', { name: 'Settings' });
    screen.getByRole('button', { name: 'On now Esc, close settings' }).focus();
    await user.tab({ shift: true });
    expect(d).toContainElement(document.activeElement as HTMLElement);
    await user.tab();
    expect(d).toContainElement(document.activeElement as HTMLElement);
  });

  it('has no break-presentation chooser: breaks are always a lower-third', async () => {
    const { user } = open();
    await user.click(tab('Breaks & display'));
    expect(screen.queryByText('Tiles in break')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Dim in place' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Collapse to a bar' })).toBeNull();
    expect(screen.queryByText(/Collapse to a bar/)).toBeNull();
    expect(screen.queryByText(/^(Dim|Bar)( · SF)?$/)).toBeNull();
    expect(screen.getByText(/lower-third/)).toBeInTheDocument();
  });

  it('moves picture-card radios with the arrow keys', async () => {
    const { bridge, user } = open();
    await user.click(tab('Director'));
    const swap = screen.getByRole('radio', { name: 'Swap in next-best' });
    expect(swap).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Hold the slate' })).toHaveAttribute('tabindex', '-1');
    swap.focus();
    await user.keyboard('{ArrowRight}');
    expect(bridge.saveSettings).toHaveBeenCalledWith({ featuredBreakPolicy: 'hold_slate' });
    expect(screen.getByRole('radio', { name: 'Hold the slate' })).toHaveFocus();
  });

  it('keeps the ESPN adapter off until the personal-use notice is acknowledged', async () => {
    const { bridge, user } = open();
    await user.click(screen.getByRole('radio', { name: 'ESPN site API' }));
    expect(bridge.saveSettings).not.toHaveBeenCalledWith({ dataAdapter: 'espn' });
    expect(screen.getByRole('alert')).toHaveTextContent('personal-use notice');
    expect(screen.getByText(/personal use only/i)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /personal use only/ }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({ espnPersonalUseAck: true });
  });

  it('sends the API key to the shell and clears the field (never displayed)', async () => {
    const { bridge, user } = open();
    const field = screen.getByLabelText(/CollegeFootballData API key/);
    expect(field).toHaveAttribute('type', 'password');
    await user.type(field, 'my-own-key-123456');
    await user.click(screen.getAllByRole('button', { name: 'Save key' })[0]!);
    await waitFor(() => expect(bridge.setSecret).toHaveBeenCalledWith('cfbd', 'my-own-key-123456'));
    expect(field).toHaveValue('');
  });

  it('has the timing controls with their defaults, units and bounds', async () => {
    const { user } = open();
    await user.click(tab('Timing'));
    expect(screen.getByRole('heading', { level: 3, name: 'Timing' })).toBeInTheDocument();
    const want: [string, string, string, string][] = [
      ['Commercial check', '1', '0.25', '5'],
      ['Scoreboard poll', '15', '5', '120'],
      ['Play-by-play poll', '15', '5', '120'],
      ['Big-moment hold', '15', '0', '120'],
      ['Default stream delay', '0', '0', '180'],
    ];
    for (const [name, now, min, max] of want) {
      const m = screen.getByRole('slider', { name });
      expect(m).toHaveAttribute('aria-valuenow', now);
      expect(m).toHaveAttribute('aria-valuemin', min);
      expect(m).toHaveAttribute('aria-valuemax', max);
      expect(m.getAttribute('aria-valuetext')).toMatch(/ seconds$/);
    }
    expect(tab('Timing')).toHaveAccessibleDescription('Scores every 15 s');
  });

  it('saves timing changes in ms and keeps them inside the bounds', async () => {
    const { bridge, user } = open();
    await user.click(tab('Timing'));
    const check = screen.getByRole('slider', { name: 'Commercial check' });
    check.focus();
    await user.keyboard('{ArrowRight}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ breakCheckMs: 1250 });
    await user.keyboard('{Home}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ breakCheckMs: 250 });
    const sb = screen.getByRole('slider', { name: 'Scoreboard poll' });
    sb.focus();
    await user.keyboard('{PageDown}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ scoreboardPollMs: 10_000 });
    await user.keyboard('{PageDown}{PageDown}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ scoreboardPollMs: 5_000 });
    expect(screen.getByRole('button', { name: '−1 scoreboard poll' })).toBeDisabled();
    const pbp = screen.getByRole('slider', { name: 'Play-by-play poll' });
    pbp.focus();
    await user.keyboard('{End}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ playsPollMs: 120_000 });
    await user.click(screen.getByRole('button', { name: '+1 hold' }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ bigMomentHoldMs: 16_000 });
    const delay = screen.getByRole('slider', { name: 'Default stream delay' });
    delay.focus();
    await user.keyboard('{PageUp}{PageUp}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ defaultStreamDelayMs: 10_000 });
  });

  it('shows stored timing values clamped, and junk as the default', async () => {
    const { user } = open({
      ...DEFAULT_SETTINGS,
      breakCheckMs: 99_999,
      scoreboardPollMs: 30_000,
      bigMomentHoldMs: Number.NaN,
      playsPollMs: undefined as unknown as number,
    });
    await user.click(tab('Timing'));
    expect(screen.getByRole('slider', { name: 'Commercial check' })).toHaveAttribute('aria-valuenow', '5');
    expect(screen.getByRole('slider', { name: 'Scoreboard poll' })).toHaveAttribute('aria-valuenow', '30');
    expect(screen.getByRole('slider', { name: 'Big-moment hold' })).toHaveAttribute('aria-valuenow', '15');
    expect(screen.getByRole('slider', { name: 'Play-by-play poll' })).toHaveAttribute('aria-valuenow', '15');
    expect(tab('Timing')).toHaveAccessibleDescription('Scores every 30 s');
  });

  it('has the spec tunables and none of the old director controls', async () => {
    const { user } = open();
    await user.click(tab('Director'));
    for (const name of ['Switch margin', 'Stickiness', 'Highlight discount']) {
      expect(screen.getByRole('slider', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('slider', { name: 'Director sensitivity' })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Minimum dwell' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Red-zone lock' })).toBeNull();
  });

  it('steps the switch margin by 1, 5 with PgUp/PgDn, within 0–40', async () => {
    const { bridge, user } = open();
    await user.click(tab('Director'));
    const meter = screen.getByRole('slider', { name: 'Switch margin' });
    expect(meter).toHaveAttribute('aria-valuenow', '12');
    expect(meter).toHaveAttribute('aria-valuetext', '12 points');
    // The same margin decides Auto's grid vs 1 + n shape.
    expect(screen.getByText(/Auto layout also uses it/)).toBeInTheDocument();
    meter.focus();
    await user.keyboard('{ArrowRight}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ directorMargin: 13 });
    await user.keyboard('{PageUp}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ directorMargin: 18 });
    await user.keyboard('{End}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ directorMargin: 40 });
    expect(screen.getByRole('button', { name: '+1 margin' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '−1 margin' }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ directorMargin: 39 });
    meter.focus();
    await user.keyboard('{Home}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ directorMargin: 0 });
  });

  it('saves stickiness and the highlight discount without float noise', async () => {
    const { bridge, user } = open();
    await user.click(tab('Director'));
    const sticky = screen.getByRole('slider', { name: 'Stickiness' });
    expect(sticky).toHaveAttribute('aria-valuenow', '10');
    sticky.focus();
    await user.keyboard('{PageDown}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ directorStickiness: 5 });
    const hl = screen.getByRole('slider', { name: 'Highlight discount' });
    expect(hl).toHaveAttribute('aria-valuenow', '0.55');
    expect(hl).toHaveAttribute('aria-valuetext', '0.55 times');
    hl.focus();
    await user.keyboard('{ArrowRight}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ highlightDiscount: 0.6 });
    await user.keyboard('{End}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ highlightDiscount: 1 });
    await user.keyboard('{Home}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ highlightDiscount: 0.1 });
  });

  it('saves the watermark confidence inside its bounds', async () => {
    const { bridge, user } = open();
    await user.click(tab('Director'));
    const wm = screen.getByRole('slider', { name: 'Watermark confidence' });
    expect(wm).toHaveAttribute('aria-valuenow', '0.7');
    expect(wm).toHaveAttribute('aria-valuetext', '0.70 confidence');
    expect(wm).toHaveAttribute('aria-valuemin', '0.5');
    expect(wm).toHaveAttribute('aria-valuemax', '0.95');
    wm.focus();
    await user.keyboard('{ArrowRight}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ watermarkConfidence: 0.75 });
    await user.keyboard('{End}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ watermarkConfidence: 0.95 });
    await user.keyboard('{Home}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ watermarkConfidence: 0.5 });
    expect(screen.getByText(/REPLAY or HIGHLIGHT tag/)).toBeInTheDocument();
  });

  it('saves the lookahead, the must-feature override and the mpv switch', async () => {
    const { bridge, user } = open();
    await user.click(tab('Director'));
    const look = screen.getByRole('switch', { name: 'Look ahead of delayed streams' });
    expect(look).toBeChecked();
    await user.click(look);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ directorLookahead: false });
    await user.click(tab('Favorites'));
    const must = screen.getByRole('switch', { name: 'Always feature my team when close and late' });
    expect(must).not.toBeChecked();
    await user.click(must);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ favoriteMustFeature: true });
    await user.click(tab('Breaks & display'));
    await user.click(screen.getByRole('switch', { name: /Use mpv/ }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({ useMpvForTuners: true });
  });

  it('drops the NO SPOILERS curtain from the reveal switch', async () => {
    const { bridge, user } = open();
    await user.click(tab('Breaks & display'));
    const reveal = screen.getByRole('switch', { name: 'Spoiler-free (beta)' });
    expect(reveal).toHaveAttribute('aria-checked', 'false');
    expect(reveal.querySelector('.stamp')).toHaveTextContent('NO SPOILERS');
    expect(reveal.querySelector('.stamp')).toHaveAttribute('aria-hidden', 'true');
    await user.click(reveal);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ spoilerFree: true });
  });

  it('checks a scoreboard team into favorites, grouped by sport, with its logo', async () => {
    const logo = `ezlogo://localhost/${'ab12'.repeat(8)}`;
    const { bridge, user } = open(DEFAULT_SETTINGS, {
      games: [
        game('g1', {
          status: 'in_progress',
          away: { id: 'cwt', abbr: 'CWT', name: 'Coldwater Tech', color: '#2a6f9e', rank: null, logo },
        }),
        game('g2', {
          status: 'in_progress',
          sport: 'pro_football',
          away: { id: 'p', abbr: 'LKS', name: 'Lakeshire', color: '#123456', rank: null },
          home: { id: 'q', abbr: 'GBU', name: 'Granite Bluff', color: '#654321', rank: null },
        }),
      ],
    });
    await user.click(tab('Favorites'));
    expect(screen.getByRole('group', { name: /Football · College/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Football · Pro/ })).toBeInTheDocument();
    const cwt = screen.getByRole('button', { name: 'CWT, Coldwater Tech' });
    expect(cwt).toHaveAttribute('aria-pressed', 'false');
    expect(cwt.querySelector('img')).toHaveAttribute('src', logo);
    expect(screen.getByRole('button', { name: 'LKS, Lakeshire' }).querySelector('.lg')).toHaveAttribute(
      'data-mark',
      'monogram',
    );
    await user.click(cwt);
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      favoriteTeams: [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }],
    });
  });

  it('saves a favorite sport from the major-sport list', async () => {
    const { bridge, user } = open();
    await user.click(tab('Favorites'));
    expect(screen.getByRole('button', { name: "Women's pro basketball" })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(screen.getByRole('button', { name: 'College hockey' }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({ favoriteSports: ['college_hockey'] });
  });

  it('saves the two baseball toggles', async () => {
    const { bridge, user } = open();
    await user.click(tab('Baseball'));
    const noHit = screen.getByRole('switch', { name: /No-hit watch/ });
    const pitching = screen.getByRole('switch', { name: /Pitching changes are breaks/ });
    expect(noHit).toBeChecked();
    expect(pitching).toBeChecked();
    await user.click(noHit);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ baseballNoHitWatch: false });
    await user.click(pitching);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ baseballPitchingChangeBreaks: false });
  });

  describe('stream delay knob (real per-tile delay)', () => {
    const tiles = () => {
      const s = snapshot();
      return s.tiles.map((t, i) =>
        i === 0 ? { ...t, featured: true, delayMs: 6000, delayLocked: true } : t,
      );
    };

    it('nudges the selected tile’s delay when held, and resets with Home', async () => {
      const onNudgeDelay = vi.fn();
      const { user } = open(DEFAULT_SETTINGS, { tiles: tiles(), games: snapshot().games, onNudgeDelay });
      await user.click(tab('Stream delay'));
      expect(screen.getByRole('radiogroup', { name: 'Tile' })).toBeInTheDocument();
      const knob = screen.getByRole('slider', { name: 'Delay for tile 1' });
      expect(knob).toHaveAttribute('aria-valuenow', '6');
      expect(knob).toHaveAttribute('aria-valuetext', '6.0 seconds');
      expect(knob).toHaveAttribute('aria-disabled', 'false');
      knob.focus();
      await user.keyboard('{ArrowRight}');
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, 500);
      expect(knob).toHaveAttribute('aria-valuenow', '6.5');
      await user.keyboard('{PageUp}');
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, 5000);
      await user.keyboard('{Home}');
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, -11_500);
    });

    it('locks the knob while the tile follows its picture, and the switch flips it', async () => {
      const onNudgeDelay = vi.fn();
      const onFollowPicture = vi.fn();
      const ts = tiles().map((t) => ({ ...t, delayLocked: false }));
      const { user } = open(DEFAULT_SETTINGS, { tiles: ts, onNudgeDelay, onFollowPicture });
      await user.click(tab('Stream delay'));
      const knob = screen.getByRole('slider', { name: 'Delay for tile 1' });
      expect(knob).toHaveAttribute('aria-disabled', 'true');
      knob.focus();
      await user.keyboard('{ArrowRight}');
      expect(onNudgeDelay).not.toHaveBeenCalled();
      const follow = screen.getByRole('switch', { name: 'Follow picture (auto)' });
      expect(follow).toBeChecked();
      await user.click(follow);
      expect(onFollowPicture).toHaveBeenCalledWith(0, false);
      expect(knob).toHaveAttribute('aria-disabled', 'false');
    });

    it('switches tiles with the tile radios', async () => {
      const onNudgeDelay = vi.fn();
      const { user } = open(DEFAULT_SETTINGS, { tiles: tiles(), onNudgeDelay });
      await user.click(tab('Stream delay'));
      const radios = within(screen.getByRole('radiogroup', { name: 'Tile' })).getAllByRole('radio');
      expect(radios[0]).toHaveAttribute('aria-checked', 'true');
      await user.click(radios[1]!);
      expect(screen.getByRole('slider', { name: 'Delay for tile 2' })).toBeInTheDocument();
    });

    it('says so when no tile has a stream', async () => {
      const { user } = open(DEFAULT_SETTINGS, { tiles: [] });
      await user.click(tab('Stream delay'));
      expect(screen.getByText(/No tile has a stream yet/)).toBeInTheDocument();
      expect(screen.queryByRole('slider')).toBeNull();
    });
  });

  it('plays the entrance (rise, panelIn, title roll) only with motion allowed', () => {
    const { unmount } = render(
      <SettingsPanel
        bridge={mockBridge()}
        settings={DEFAULT_SETTINGS}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(tab('Data')).toHaveClass('rise');
    expect(screen.getByRole('tabpanel')).toHaveClass('in');
    expect(screen.getByRole('dialog').querySelector('[data-testid="eh"]')).toHaveClass('go');
    unmount();
    render(
      <SettingsPanel
        bridge={mockBridge()}
        settings={DEFAULT_SETTINGS}
        reducedMotion
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(tab('Data')).not.toHaveClass('rise');
    expect(screen.getByRole('tabpanel')).not.toHaveClass('in');
    for (const eh of screen.getAllByTestId('eh')) expect(eh).not.toHaveClass('go');
  });

  it('adds an extra scoreboard row and refuses unsafe paths', async () => {
    const { bridge, user } = open();
    expect(screen.getByText(/ships none/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add scoreboard' }));
    const path = screen.getByRole('textbox', { name: 'Scoreboard path 1' });
    expect(path).toHaveAttribute('placeholder', 'sport/league');
    expect(screen.getByRole('combobox', { name: 'Sport for scoreboard 1' })).toHaveValue('baseball');

    await user.type(path, '../x{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent(/“\.\.”/);
    expect(path).toHaveAttribute('aria-invalid', 'true');

    await user.clear(path);
    await user.type(path, 'https://example.org/x{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent(/path only/);
    expect(bridge.saveSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ espnSportPaths: expect.anything() }),
    );

    await user.clear(path);
    await user.type(path, '/diamond/pro/{Enter}');
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      espnSportPaths: [{ sport: 'baseball', path: 'diamond/pro' }],
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('changes the sport of a saved scoreboard and removes it', async () => {
    const { bridge, user } = open({
      ...DEFAULT_SETTINGS,
      espnSportPaths: [{ sport: 'baseball', path: 'diamond/pro' }],
    });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sport for scoreboard 1' }), 'hockey');
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      espnSportPaths: [{ sport: 'hockey', path: 'diamond/pro' }],
    });
    await user.click(screen.getByRole('button', { name: 'Remove scoreboard 1' }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ espnSportPaths: [] });
  });
});
