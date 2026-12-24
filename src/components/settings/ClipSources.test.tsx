import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../bridge';
import { goBack } from '../../lib/backStack';
import { MAX_CLIP_SOURCES } from '../../lib/clipSources';
import { mockBridge, snapshot } from '../../test/fixtures';
import type { ClipSourceCheck, ClipSourcePref, ClipSourceStatus, Settings } from '../../types';
import { SettingsPanel } from '../SettingsPanel';

const reel: ClipSourcePref = { id: 'PLfictional-one', label: 'Placeholder reel', enabled: true };
const plays: ClipSourcePref = { id: 'UCfictional-two', label: '', enabled: true };
const presets = [
  { id: 'UCfictional-aaa', label: 'Placeholder Sports' },
  { id: 'UCfictional-bbb', label: 'Placeholder Tonight' },
];
const found = (over: Partial<ClipSourceCheck> = {}): ClipSourceCheck => ({
  id: 'UCfictional-new',
  title: 'Fictional Highlights',
  clips: 12,
  problem: null,
  ...over,
});

/** Settings › News & clips over a bridge that keeps what is saved. */
function setup(over: Partial<Settings> = {}, touch = false) {
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    dataAdapter: 'espn',
    clipSources: [reel, plays],
    clipPresets: presets,
    ...over,
  };
  const bridge = mockBridge(snapshot(), settings);
  let now = settings;
  vi.mocked(bridge.saveSettings).mockImplementation(async (patch) => (now = { ...now, ...patch }));
  vi.mocked(bridge.getClipSources).mockResolvedValue([
    { id: reel.id, title: 'Reel', state: 'working', reason: null, lastOkAt: 1, clips: 9 },
    {
      id: plays.id,
      title: 'Fictional Plays',
      state: 'failing',
      reason: 'No answer',
      lastOkAt: null,
      clips: 0,
    },
  ]);
  function Host() {
    const [s, setS] = useState(settings);
    return (
      <SettingsPanel
        bridge={bridge}
        settings={s}
        initialTab="news"
        touch={touch}
        onChange={setS}
        onClose={vi.fn()}
      />
    );
  }
  render(<Host />);
  return { bridge, user: userEvent.setup(), list: () => now.clipSources };
}
const row = (name: string) => screen.getByText(name, { selector: 'b' }).closest('li')!;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const field = () => screen.getByRole('textbox', { name: 'YouTube channel or playlist link' });

describe.each([
  ['desktop', false],
  ['phone', true],
])('clip channels in Settings, %s', (_, touch) => {
  it('lists every channel with its name and how its last read went, without a key', async () => {
    setup(
      { clipSources: [reel, plays, { ...reel, id: 'PLfictional-off', label: 'Resting', enabled: false }] },
      touch,
    );
    // Its own title, once a read gave one.
    await screen.findByText('Fictional Plays');
    expect(row('Placeholder reel')).toHaveTextContent('Playlist · 9 clips');
    expect(row('Fictional Plays')).toHaveTextContent('Channel · No answer. EndZone will try again.');
    expect(row('Resting')).toHaveTextContent('Off');
    expect(screen.getByRole('heading', { name: /Clip channels/ })).toHaveTextContent('2 on');
    expect(screen.getByText(/No key or account needed/)).toBeInTheDocument();
  });

  it('turns one off, removes one, and offers a removed preset again', async () => {
    const preset = { ...presets[0]!, enabled: true };
    const { user, list } = setup({ clipSources: [reel, preset] }, touch);
    await user.click(screen.getByRole('switch', { name: 'Placeholder reel' }));
    await waitFor(() => expect(list()).toEqual([{ ...reel, enabled: false }, preset]));
    expect(screen.queryByRole('button', { name: 'Add Placeholder Sports' })).toBeNull();
    await user.click(button('Remove Placeholder Sports'));
    await waitFor(() => expect(list()).toEqual([{ ...reel, enabled: false }]));
    // A second press can't take the next one too.
    expect(button('Edit Placeholder reel')).toHaveFocus();
    expect(button('Add Placeholder Sports')).toBeInTheDocument();
    await user.click(button('Remove Placeholder reel'));
    await screen.findByText(/No clip channels/);
    expect(list()).toEqual([]);
  });

  it('adds a suggestion with one press', async () => {
    const { bridge, user, list } = setup({}, touch);
    await user.click(button('Add Placeholder Sports'));
    await waitFor(() => expect(list().at(-1)).toEqual({ ...presets[0], enabled: true }));
    expect(bridge.checkClipSource).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add Placeholder Sports' })).toBeNull();
    expect(button('Add Placeholder Tonight')).toHaveFocus();
  });

  it('adds a pasted link under the channel’s own name', async () => {
    const { bridge, user, list } = setup({}, touch);
    vi.mocked(bridge.checkClipSource).mockResolvedValue(found());
    expect(button('Add')).toBeDisabled();
    await user.type(field(), ' youtube.com/@fictional {Enter}');
    await waitFor(() =>
      expect(list().at(-1)).toEqual({ id: 'UCfictional-new', label: 'Fictional Highlights', enabled: true }),
    );
    expect(bridge.checkClipSource).toHaveBeenCalledExactlyOnceWith('youtube.com/@fictional');
    expect(field()).toHaveValue('');
  });

  it('renames one and changes its link in place', async () => {
    const { bridge, user, list } = setup({}, touch);
    await screen.findByText('Fictional Plays');
    await user.click(button('Edit Placeholder reel'));
    const form = within(screen.getByRole('form', { name: 'Edit Placeholder reel' }));
    expect(form.getByLabelText('Name')).toHaveFocus();
    expect(form.getByLabelText('Link')).toHaveValue('https://www.youtube.com/playlist?list=PLfictional-one');
    await user.clear(form.getByLabelText('Name'));
    await user.type(form.getByLabelText('Name'), 'Best plays{Enter}');
    await waitFor(() => expect(list()).toEqual([{ ...reel, label: 'Best plays' }, plays]));
    expect(bridge.checkClipSource).not.toHaveBeenCalled();
    expect(button('Edit Best plays')).toHaveFocus();

    // A new link brings its own name, unless one was typed.
    vi.mocked(bridge.checkClipSource).mockResolvedValue(found());
    await user.click(button('Edit Best plays'));
    await user.clear(screen.getByLabelText('Link'));
    await user.type(screen.getByLabelText('Link'), '@fictional');
    await user.click(button('Save'));
    await waitFor(() =>
      expect(list()).toEqual([
        { id: 'UCfictional-new', label: 'Fictional Highlights', enabled: true },
        plays,
      ]),
    );
    await waitFor(() => expect(button('Edit Fictional Highlights')).toHaveFocus());
  });
});

describe('clip channels in Settings, when something is off', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('says why a link can’t be used and keeps it in the field', async () => {
    const { bridge, user, list } = setup();
    vi.mocked(bridge.checkClipSource).mockResolvedValue(found({ id: null, problem: 'Not a YouTube link.' }));
    await user.type(field(), 'example.org{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not a YouTube link.');
    expect(field()).toHaveValue('example.org');
    expect(field()).toHaveAccessibleDescription('Not a YouTube link.');
    expect(screen.queryByRole('button', { name: 'Add anyway' })).toBeNull();
    vi.mocked(bridge.checkClipSource).mockRejectedValue(new Error('No network'));
    await user.click(button('Add'));
    expect(await screen.findByText('No network')).toBeInTheDocument();
    expect(list()).toEqual([reel, plays]);
  });

  it('refuses one that is already there, whatever its link looked like', async () => {
    const { bridge, user, list } = setup();
    vi.mocked(bridge.checkClipSource).mockResolvedValue(found({ id: reel.id }));
    await user.type(field(), '@reel{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Placeholder reel is already in your list.');
    expect(list()).toHaveLength(2);
  });

  it('can add one whose feed can’t be read right now', async () => {
    const { bridge, user, list } = setup();
    vi.mocked(bridge.checkClipSource).mockResolvedValue(found({ title: '', problem: 'No answer' }));
    await user.type(field(), 'PLsomething{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('No answer');
    expect(list()).toHaveLength(2);
    await user.click(button('Add anyway'));
    await waitFor(() => expect(list().at(-1)).toEqual({ id: 'UCfictional-new', label: '', enabled: true }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stops at the limit', async () => {
    const many = Array.from({ length: MAX_CLIP_SOURCES }, (_, i) => ({ ...reel, id: `PLfictional-${i}` }));
    const { bridge, user } = setup({ clipSources: many });
    await user.click(button('Add Placeholder Sports'));
    expect(await screen.findByRole('alert')).toHaveTextContent('up to 20 clip channels');
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('back closes the edit form and changes nothing', async () => {
    const { bridge, user } = setup();
    await user.click(button('Edit Placeholder reel'));
    await user.type(screen.getByLabelText('Name'), ' changed');
    act(() => void goBack());
    expect(screen.queryByRole('form', { name: /^Edit/ })).toBeNull();
    expect(button('Edit Placeholder reel')).toHaveFocus();
    expect(bridge.saveSettings).not.toHaveBeenCalled();
  });

  it('a title that arrives while its form is open is not saved as the user’s name', async () => {
    const { bridge, user, list } = setup();
    let answer: (rows: ClipSourceStatus[]) => void = () => undefined;
    vi.mocked(bridge.getClipSources).mockReturnValue(new Promise((r) => (answer = r)));
    await user.click(screen.getByRole('switch', { name: 'Placeholder reel' }));
    await waitFor(() => expect(list()[0]!.enabled).toBe(false));
    await user.click(button(/^Edit (UCfictional-two|Fictional Plays)$/));
    await act(async () =>
      answer([
        { id: plays.id, title: 'Another title', state: 'working', reason: null, lastOkAt: 1, clips: 1 },
      ]),
    );
    await screen.findByText('Another title');
    await user.click(button('Save'));
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(2));
    expect(list()[1]).toEqual(plays);
  });

  it('what is typed during a lookup stays', async () => {
    const { bridge, user, list } = setup();
    let answer: (check: ClipSourceCheck) => void = () => undefined;
    vi.mocked(bridge.checkClipSource).mockReturnValue(new Promise((r) => (answer = r)));
    await user.type(field(), '@one{Enter}');
    expect(button('Checking…')).toBeInTheDocument();
    await user.type(field(), 'more');
    await act(async () => answer(found()));
    await waitFor(() => expect(list()).toHaveLength(3));
    expect(field()).toHaveValue('@onemore');
  });

  it('two quick changes both stay', async () => {
    const { user, list } = setup();
    await user.click(screen.getByRole('switch', { name: 'Placeholder reel' }));
    await user.click(button('Add Placeholder Sports'));
    await user.click(button('Add Placeholder Tonight'));
    await waitFor(() => expect(list()).toHaveLength(4));
    expect(list()[0]!.enabled).toBe(false);
  });

  it('shows a refused save', async () => {
    const { bridge, user } = setup();
    vi.mocked(bridge.saveSettings).mockRejectedValue(new Error('Settings could not be saved'));
    await user.click(button('Remove Placeholder reel'));
    expect(await screen.findByText('Settings could not be saved')).toBeInTheDocument();
    expect(row('Placeholder reel')).toBeInTheDocument();
  });

  it('the demo says its clips are its own', () => {
    setup({ dataAdapter: 'demo' });
    expect(screen.getByText(/made-up clips/)).toHaveClass('note-in');
  });
});

describe('the video API key', () => {
  it('is optional, still saves, and can be removed', async () => {
    const { bridge, user } = setup();
    expect(screen.getByRole('heading', { name: /Video API key/ })).toHaveTextContent('not set · optional');
    expect(screen.getByText(/clips work without one/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove key' })).toBeNull();
    vi.mocked(bridge.setSecret).mockResolvedValue({ ...DEFAULT_SETTINGS, youtubeKeyHint: 'set (…1234)' });
    await user.type(screen.getByLabelText('Video API key'), 'fictional-key-1234');
    await user.click(button('Save key'));
    expect(bridge.setSecret).toHaveBeenLastCalledWith('youtube', 'fictional-key-1234');
    vi.mocked(bridge.setSecret).mockResolvedValue(DEFAULT_SETTINGS);
    await user.click(await screen.findByRole('button', { name: 'Remove key' }));
    expect(bridge.setSecret).toHaveBeenLastCalledWith('youtube', '');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove key' })).toBeNull());
    expect(screen.getByLabelText('Video API key')).toHaveFocus();
  });
});
