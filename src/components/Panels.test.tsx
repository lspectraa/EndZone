import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { game, mockBridge, snapshot } from '../test/fixtures';
import { SettingsPanel } from './SettingsPanel';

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

  it('the demo points at the personal-use scoreboard for real scores (Dec7-E3)', () => {
    const text = /The demo is a fictional slate\. Real scores for every sport come from the personal-use/;
    const { unmount } = render(
      <SettingsPanel
        bridge={mockBridge(snapshot(), DEFAULT_SETTINGS)}
        settings={DEFAULT_SETTINGS}
        initialTab="data"
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(text)).toHaveClass('note-in');
    // ESPN is the only live source (ez-008): no CollegeFootballData choice or key field.
    const source = screen.getByRole('radiogroup', { name: 'Score data source' });
    expect(within(source).getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: /CollegeFootballData/ })).toBeNull();
    expect(screen.queryByLabelText(/CollegeFootballData/)).toBeNull();
    unmount();
    const espn = { ...DEFAULT_SETTINGS, dataAdapter: 'espn' as const, espnPersonalUseAck: true };
    render(
      <SettingsPanel
        bridge={mockBridge(snapshot(), espn)}
        settings={espn}
        initialTab="data"
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(text)).toBeNull();
  });

  it('news box links to Manage feeds', async () => {
    const onManage = vi.fn();
    const { user } = open(DEFAULT_SETTINGS, { initialTab: 'news', onManageFeeds: onManage });
    const on = DEFAULT_SETTINGS.newsFeeds.filter((f) => f.enabled).length;
    expect(screen.getAllByText(`${on} on`).length).toBeGreaterThan(0);
    expect(screen.getByText(/news feeds \(ESPN, Yahoo Sports\) and clip channels/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage feeds' }));
    expect(onManage).toHaveBeenCalled();
  });

  it('the close button names its key (Dec7-E4)', () => {
    open();
    expect(screen.getByRole('button', { name: /close settings/ })).toHaveAttribute(
      'aria-keyshortcuts',
      'Escape',
    );
  });

  it('keeps a drag titlebar above the back button on macOS and Windows', () => {
    open(DEFAULT_SETTINGS, { titlebar: 'macos' });
    const mac = screen.getByRole('dialog', { name: 'Settings' });
    const macBar = mac.querySelector('.set-titlebar');
    expect(macBar).toHaveAttribute('data-tauri-drag-region', 'deep');
    expect(macBar).toHaveAttribute('aria-hidden', 'true');
    const back = within(mac).getByRole('button', { name: /close settings/ });
    expect(macBar?.contains(back)).toBe(false);
    expect(macBar).not.toBeNull();
    if (macBar == null) return;
    expect(macBar.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(mac).queryByRole('button', { name: 'Minimize' })).toBeNull();
    expect(within(mac).queryByRole('button', { name: 'Close' })).toBeNull();
    cleanup();

    const onMinimize = vi.fn();
    const onToggleMaximize = vi.fn();
    const onWindowClose = vi.fn();
    open(DEFAULT_SETTINGS, {
      titlebar: 'windows',
      windowFocused: false,
      onMinimize,
      onToggleMaximize,
      onWindowClose,
    });
    const win = screen.getByRole('dialog', { name: 'Settings' });
    const winBar = win.querySelector('.set-titlebar');
    expect(winBar).toHaveAttribute('data-tauri-drag-region', 'deep');
    expect(winBar).toHaveAttribute('data-focused', '0');
    expect(winBar).not.toHaveAttribute('aria-hidden');
    const winBack = within(win).getByRole('button', { name: /close settings/ });
    expect(winBar?.contains(winBack)).toBe(false);
    fireEvent.click(within(win).getByRole('button', { name: 'Minimize' }));
    fireEvent.click(within(win).getByRole('button', { name: 'Maximize' }));
    fireEvent.click(within(win).getByRole('button', { name: 'Close' }));
    expect(onMinimize).toHaveBeenCalledOnce();
    expect(onToggleMaximize).toHaveBeenCalledOnce();
    expect(onWindowClose).toHaveBeenCalledOnce();

    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../styles/settings.css'), 'utf8');
    expect(css).toContain('.set-screen:not(.su-screen):has(> .set-titlebar)');
    expect(css).toContain('grid-template-rows: var(--titlebar-h) minmax(0, 1fr)');
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'SettingsPanel.tsx'), 'utf8');
    expect(src).not.toMatch(/onDoubleClick|dblclick|internal_toggle_maximize/);
  });

  it('leaves the settings screen without a titlebar on Linux and in the browser', () => {
    open();
    expect(screen.getByRole('dialog', { name: 'Settings' }).querySelector('.set-titlebar')).toBeNull();
  });

  it('is a full-screen dialog with nine sections in a vertical tablist, Sources second', () => {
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
      expect.stringMatching(/^Sources/),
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
    expect(tab('Sources')).toHaveAttribute('aria-selected', 'true');
    expect(tab('Sources')).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'Sources' })).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: 'Live, close settings' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    const d = screen.getByRole('dialog', { name: 'Settings' });
    screen.getByRole('button', { name: 'Live, close settings' }).focus();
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
    const { bridge, user } = open(DEFAULT_SETTINGS, { initialTab: 'news' });
    const field = screen.getByLabelText(/Video API key/);
    expect(field).toHaveAttribute('type', 'password');
    await user.type(field, 'my-own-key-123456');
    await user.click(screen.getByRole('button', { name: 'Save key' }));
    await waitFor(() => expect(bridge.setSecret).toHaveBeenCalledWith('youtube', 'my-own-key-123456'));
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
    expect(screen.getByRole('slider', { name: 'Auto layout wait' })).toHaveAttribute('aria-valuenow', '8');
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

  it('turns the dynamic background off and on (ez-026)', async () => {
    const { bridge, onChange, user } = open();
    await user.click(tab('Breaks & display'));
    const sw = screen.getByRole('switch', { name: 'Dynamic background' });
    expect(sw).toBeChecked();
    expect(sw).toHaveAccessibleDescription('Live page · follows the sport and the teams as you scroll');
    await user.click(sw);
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ dynamicBackground: false });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ dynamicBackground: false }));
    cleanup();
    const off = open({ ...DEFAULT_SETTINGS, dynamicBackground: false });
    await off.user.click(tab('Breaks & display'));
    const again = screen.getByRole('switch', { name: 'Dynamic background' });
    expect(again).not.toBeChecked();
    await off.user.click(again);
    expect(off.bridge.saveSettings).toHaveBeenLastCalledWith({ dynamicBackground: true });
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
    expect(screen.getByRole('group', { name: /Football · NCAA Football/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /Football · NFL/ })).toBeInTheDocument();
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

  it('stars a team that is not playing today', async () => {
    const { bridge, user } = open(DEFAULT_SETTINGS, { games: [game('g1')] });
    vi.mocked(bridge.teamCatalog).mockResolvedValue([
      { id: 'rmc', name: 'Red Mesa', abbr: 'RMC', sport: 'college_football', color: '#8d3b2f' },
    ]);
    await user.click(tab('Favorites'));
    const rmc = await screen.findByRole('button', { name: 'RMC, Red Mesa' });
    expect(rmc).toHaveAttribute('aria-pressed', 'false');
    await user.click(rmc);
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      favoriteTeams: [{ id: 'rmc', name: 'Red Mesa', abbr: 'RMC', sport: 'college_football' }],
    });
  });

  it('hides a long list of teams that are not playing until you search', async () => {
    const { bridge, user } = open(DEFAULT_SETTINGS, { games: [game('g1')] });
    const extra = Array.from({ length: 49 }, (_, i) => ({
      id: `s${i}`,
      name: `School ${i}`,
      abbr: `S${i}`,
      sport: 'college_football' as const,
      color: '#112233',
    }));
    vi.mocked(bridge.teamCatalog).mockResolvedValue([
      ...extra,
      { id: 'rmc', name: 'Red Mesa', abbr: 'RMC', sport: 'college_football', color: '#8d3b2f' },
    ]);
    await user.click(tab('Favorites'));
    expect(await screen.findByRole('button', { name: 'CWT, Coldwater Tech' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'RMC, Red Mesa' })).toBeNull();
    expect(screen.getByText('Search to add a team that is not playing today.')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Find a team' }), 'mesa');
    expect(await screen.findByRole('button', { name: 'RMC, Red Mesa' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'CWT, Coldwater Tech' })).toBeNull();
  });

  it('saves a favorite sport from the major-sport list', async () => {
    const { bridge, user } = open();
    await user.click(tab('Favorites'));
    expect(screen.getByRole('button', { name: 'WNBA' })).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: 'NCAA Hockey' }));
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

    it('on a phone, buttons make the steps the keys make (ez-025)', async () => {
      const onNudgeDelay = vi.fn();
      const { user } = open(DEFAULT_SETTINGS, {
        tiles: tiles(),
        onNudgeDelay,
        touch: true,
        initialTab: 'delay',
      });
      const knob = screen.getByRole('slider', { name: 'Delay for tile 1' });
      const steps = within(screen.getByRole('group', { name: 'Change the delay for tile 1' }));
      const step = (name: string) => steps.getByRole('button', { name });
      expect(steps.getAllByRole('button').map((b) => b.textContent)).toEqual([
        '−5 s',
        '−0.5 s',
        '+0.5 s',
        '+5 s',
      ]);
      await user.click(step('+0.5 s'));
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, 500);
      await user.click(step('+5 s'));
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, 5000);
      expect(knob).toHaveAttribute('aria-valuenow', '11.5');
      await user.click(step('−0.5 s'));
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, -500);
      await user.click(step('−5 s'));
      await user.click(step('−5 s'));
      // One second was left: it stops at 0, and there is nothing more to take away.
      await user.click(step('−5 s'));
      expect(onNudgeDelay).toHaveBeenLastCalledWith(0, -1000);
      expect(knob).toHaveAttribute('aria-valuenow', '0');
      expect(step('−5 s')).toBeDisabled();
      expect(step('−0.5 s')).toBeDisabled();
      expect(step('+0.5 s')).toBeEnabled();
    });

    it('the buttons wait while the tile follows its picture (ez-025)', async () => {
      const onNudgeDelay = vi.fn();
      const ts = tiles().map((t) => ({ ...t, delayLocked: false }));
      const { user } = open(DEFAULT_SETTINGS, { tiles: ts, onNudgeDelay, touch: true, initialTab: 'delay' });
      const steps = within(screen.getByRole('group', { name: 'Change the delay for tile 1' }));
      for (const b of steps.getAllByRole('button')) expect(b).toBeDisabled();
      await user.click(screen.getByRole('switch', { name: 'Follow picture (auto)' }));
      for (const b of steps.getAllByRole('button')) expect(b).toBeEnabled();
    });

    it('the desktop keeps the dial, its keys and their text as they were (ez-025)', () => {
      open(DEFAULT_SETTINGS, { tiles: tiles(), initialTab: 'delay' });
      expect(screen.queryByRole('group', { name: /Change the delay/ })).toBeNull();
      expect(document.querySelector('.knobwrap .desc')?.textContent).toBe(
        'Stepped dial, 0.5 s detents; the arc shows 0–60 s and longer delays read m:ss (up to 10 min). ' +
          '←/→ nudge 0.5 s, PgUp/PgDn 5 s, Home resets to 0.',
      );
      cleanup();
      open(DEFAULT_SETTINGS, { initialTab: 'time' });
      expect([...document.querySelectorAll('.set-stage .hint')].map((h) => h.textContent)).toEqual(
        expect.arrayContaining([
          '←/→ step 0.25 s, PgUp/PgDn 1 s.',
          '←/→ step 1 s, PgUp/PgDn 5 s. 0 cuts without holding.',
        ]),
      );
    });

    it('says so when no tile has a stream', async () => {
      const { user } = open(DEFAULT_SETTINGS, { tiles: [] });
      await user.click(tab('Stream delay'));
      expect(screen.getByText(/No tile has a stream yet/)).toBeInTheDocument();
      expect(screen.queryByRole('slider')).toBeNull();
    });
  });

  describe('the open section’s tab on a phone (ez-025)', () => {
    // The row of tabs is 344 px wide and each tab 100 px. jsdom does no layout of its own.
    const ROW = { left: 16, right: 360 };
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        const row = this.parentElement;
        if (this.getAttribute('role') !== 'tab' || !row)
          return new DOMRect(ROW.left, 0, ROW.right - ROW.left);
        const left = ROW.left + [...row.children].indexOf(this) * 100 - row.scrollLeft;
        return new DOMRect(left, 0, 100, 44);
      });
    });
    afterEach(() => vi.restoreAllMocks());

    const shown = (name: string) => {
      const { left, right } = tab(name).getBoundingClientRect();
      return left >= ROW.left && right <= ROW.right;
    };

    it('is in view whole, also when half of it already was', async () => {
      const { user } = open(DEFAULT_SETTINGS, { touch: true, initialTab: 'news' });
      expect(shown('News & clips')).toBe(true);
      await user.click(tab('Data'));
      expect(shown('Data')).toBe(true);
      cleanup();
      // The fourth tab ends 56 px past the edge: a browser takes that for "in view".
      const again = open(DEFAULT_SETTINGS, { touch: true });
      expect(shown('Director')).toBe(false);
      await again.user.click(tab('Director'));
      expect(shown('Director')).toBe(true);
      // Some of the next one shows, so the row looks like it goes on.
      expect(tab('Baseball').getBoundingClientRect().left).toBeLessThan(ROW.right);
    });

    it('is left to the browser on the desktop', async () => {
      const { user } = open(DEFAULT_SETTINGS, { initialTab: 'news' });
      expect(screen.getByRole('tablist').scrollLeft).toBe(0);
      await user.click(tab('Timing'));
      expect(screen.getByRole('tablist').scrollLeft).toBe(0);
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
