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
        { id: 'ex:1', type: 'sport', name: 'Example game', catalog: 'Example live' },
        { id: 'ex:2', type: 'sport', name: 'Later game', catalog: 'Example later' },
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
      ignored: [['Example peer result', 'peer_to_peer']],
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
    expect(screen.getByText(/peer to peer · ignored/)).toBeInTheDocument();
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

  it('shows account import off and disabled', () => {
    open();
    const box = screen.getByRole('checkbox', { name: /Import add-ons from an account/ });
    expect(box).toBeDisabled();
    expect(box).not.toBeChecked();
  });
});

describe('SettingsPanel', () => {
  function open(settings = DEFAULT_SETTINGS) {
    const bridge = mockBridge(snapshot(), settings);
    const onChange = vi.fn();
    render(<SettingsPanel bridge={bridge} settings={settings} onChange={onChange} onClose={vi.fn()} />);
    return { bridge, onChange, user: userEvent.setup() };
  }

  it('defaults to dim-in-place and can switch to collapse', async () => {
    const { bridge, user } = open();
    expect(screen.getByRole('radio', { name: 'Dim in place' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('radio', { name: 'Collapse to a bar' }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({ breakPresentation: 'collapse' });
  });

  it('keeps the ESPN adapter off until the personal-use notice is acknowledged', async () => {
    const { bridge, user } = open();
    await user.click(screen.getByRole('radio', { name: 'ESPN site API' }));
    expect(bridge.saveSettings).not.toHaveBeenCalledWith({ dataAdapter: 'espn' });
    expect(screen.getByRole('alert')).toHaveTextContent('personal-use notice');
    expect(screen.getByText(/personal use only/i)).toBeInTheDocument();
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

  it('exposes sensitivity 1–7 and minimum dwell', async () => {
    open();
    const s = screen.getByRole('slider', { name: /Sensitivity/ });
    expect(s).toHaveAttribute('min', '1');
    expect(s).toHaveAttribute('max', '7');
    expect(screen.getByRole('spinbutton', { name: /Minimum dwell/ })).toHaveValue(20);
  });

  it('checks a scoreboard team into favorites, grouped by sport', async () => {
    const bridge = mockBridge(snapshot(), DEFAULT_SETTINGS);
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <SettingsPanel
        bridge={bridge}
        settings={DEFAULT_SETTINGS}
        games={[
          game('g1', { status: 'in_progress' }),
          game('g2', {
            status: 'in_progress',
            sport: 'pro_football',
            away: { id: 'p', abbr: 'LKS', name: 'Lakeshire', color: '#123456', rank: null },
            home: { id: 'q', abbr: 'GBU', name: 'Granite Bluff', color: '#654321', rank: null },
          }),
        ]}
        onChange={onChange}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('group', { name: /Football · College/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Football · Pro/ })).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'CWT · Coldwater Tech' }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      favoriteTeams: [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }],
    });
  });

  it('saves a favorite sport from the major-sport list', async () => {
    const { bridge, user } = open();
    expect(screen.getByRole('button', { name: "Women's pro basketball" })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await user.click(screen.getByRole('button', { name: 'College hockey' }));
    expect(bridge.saveSettings).toHaveBeenCalledWith({ favoriteSports: ['college_hockey'] });
  });

  it('saves the two baseball toggles', async () => {
    const { bridge, user } = open();
    const noHit = screen.getByRole('checkbox', { name: /No-hit watch/ });
    const pitching = screen.getByRole('checkbox', { name: /Pitching changes are breaks/ });
    expect(noHit).toBeChecked();
    expect(pitching).toBeChecked();
    await user.click(noHit);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ baseballNoHitWatch: false });
    await user.click(pitching);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ baseballPitchingChangeBreaks: false });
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
