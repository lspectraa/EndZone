import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { mockBridge, snapshot } from '../test/fixtures';
import { SettingsPanel } from './SettingsPanel';
import { SourcesPanel } from './SourcesPanel';

describe('SourcesPanel', () => {
  function open() {
    const bridge = mockBridge();
    const onSourcesChanged = vi.fn();
    const onNudgeDelay = vi.fn();
    const s = snapshot();
    render(
      <SourcesPanel
        bridge={bridge}
        mode="demo"
        tiles={s.tiles}
        games={s.games}
        onClose={vi.fn()}
        onNudgeDelay={onNudgeDelay}
        onSourcesChanged={onSourcesChanged}
      />,
    );
    return { bridge, onSourcesChanged, onNudgeDelay, user: userEvent.setup() };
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

  it('lists per-tile break detection and delay with −/+ controls', async () => {
    const { user, onNudgeDelay } = open();
    const table = screen.getByRole('table');
    expect(within(table).getAllByText('Data + scorebug').length).toBeGreaterThan(0);
    await user.click(within(table).getByRole('button', { name: 'More delay for tile 1' }));
    expect(onNudgeDelay).toHaveBeenCalledWith(0, 500);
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
});
