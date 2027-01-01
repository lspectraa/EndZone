import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge';
import {
  NoNativeMedia,
  parseNativeState,
  type MediaCommand,
  type NativeEvent,
  type NativeMedia,
} from '../bridge/mobileNative';
import { game, mockBridge, slotsView, snapshot, tile } from '../test/fixtures';
import type { SourceEntry, SourcesState, UiSnapshot } from '../types';
import { PREFS_KEY } from './lib/prefs';
import { SETTINGS_GROUPS } from './lib/settingsPages';
import { MobileApp } from './MobileApp';

// The phone's Settings after its redesign (ez-033): a page over the tab, six groups, one rail of chips.

const NAMES = ['AAA', 'BBB'];
/** Two live games on two screens. Fictional teams. */
const board = (): UiSnapshot => ({
  ...snapshot(),
  games: NAMES.map((abbr, n) =>
    game(`g${n}`, {
      away: { id: `a${n}`, abbr, name: `Away ${n}`, color: '#336699', rank: null },
      home: { id: `h${n}`, abbr: 'HOM', name: `Home ${n}`, color: '#996633', rank: null },
    }),
  ),
  tiles: NAMES.map((_, n) => tile(n, `g${n}`, { featured: n === 0, audible: n === 0 })),
  featured: 0,
  audioTile: 0,
  scores: [],
  news: [],
  slots: slotsView([90, 70], [0, 1]),
});

async function open(media: NativeMedia = new NoNativeMedia(), bridge: Bridge = mockBridge(board())) {
  const user = userEvent.setup();
  render(<MobileApp bridge={bridge} media={media} />);
  await screen.findByRole('navigation', { name: 'Main' });
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  return { user, bridge };
}
const dialog = () => screen.getByRole('dialog', { name: 'Settings' });
const settings = () => within(dialog());
const row = (name: RegExp) => settings().getByRole('button', { name });
const heading = () => settings().getByRole('heading', { level: 1 });
const tabs = () => within(screen.getByRole('navigation', { name: 'Main' }));
const back = () => {
  let handled = false;
  act(() => {
    handled = (window as Window & { __endzoneBack?: () => boolean }).__endzoneBack?.() ?? false;
  });
  return handled;
};
const saved = () => JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Record<string, unknown>;

/** An Android phone whose answers and events the test decides. */
function android(state: Record<string, unknown> = {}) {
  const sent: MediaCommand[] = [];
  let emit: (e: NativeEvent) => void = () => undefined;
  const media: NativeMedia = {
    available: true,
    lastError: null,
    command: vi.fn(async (c: MediaCommand) => {
      sent.push(c);
      if (c.type === 'request_notifications') state = { ...state, notifications: 'granted' };
      return parseNativeState({ pipSupported: true, systemVolume: 7, systemMax: 15, ...state });
    }),
    subscribe: (f) => {
      emit = f;
      return () => undefined;
    },
  };
  return { media, sent, emit: (e: NativeEvent) => act(() => emit(e)) };
}

const entry: SourceEntry = {
  id: 'ent-1',
  kind: 'playlist',
  kindLabel: 'Playlist',
  name: 'Home lineup',
  enabled: true,
  rank: 1,
  address: 'https://lists.example.com/home.m3u',
  host: 'lists.example.com',
  carries: '6 channels',
  status: 'working',
  reason: '',
  lastChecked: null,
  channelCount: 6,
  hiddenCount: 0,
  skipped: 0,
  groups: [],
  catalogsOff: [],
  headers: [],
  version: '',
};

beforeEach(() => localStorage.removeItem(PREFS_KEY));

describe('the phone’s Settings (ez-033)', () => {
  it('has the sources first, then six groups that say what is in them', async () => {
    await open();
    expect(heading()).toHaveTextContent('Settings');
    expect(
      settings()
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent),
    ).toEqual(['Sources', 'Preferences']);
    const rows = within(settings().getByRole('list')).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual([
      '01 General Appearance, favorites, news',
      '02 Live & Scores Data, timing',
      '03 Multiview Layout, director, multipliers',
      '04 Playback Phone, stream delay',
      '05 Notifications Playback',
      expect.stringMatching(/^06 About v\d+\.\d+\.\d+$/),
    ]);
  });

  it('is a page over the tab: what is under it is out of reach, the tabs are not', async () => {
    const { user } = await open();
    // Not modal: focus may go on to the tabs.
    expect(dialog()).not.toHaveAttribute('aria-modal');
    // Settings is over Live.
    const under = document.querySelector('.m-page')!;
    expect(under).toHaveAttribute('inert');
    expect(under.querySelector('.m-home')).not.toBeNull();
    await user.click(tabs().getByRole('button', { name: /News/ }));
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'News' })).toBeInTheDocument();
    // The next time it starts at its list again.
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(heading()).toHaveTextContent('Settings');
  });

  it('a group opens at its first page, and its chips are the others', async () => {
    const { user } = await open();
    for (const g of SETTINGS_GROUPS) {
      await user.click(row(new RegExp(`^${g.n} `)));
      expect(heading()).toHaveTextContent(g.title);
      // The name of the new page is read out, and the keyboard goes on from there.
      expect(heading()).toHaveFocus();
      const rail = settings().queryByRole('region', { name: `${g.title} settings` });
      expect(rail === null).toBe(g.pages.length === 1);
      if (rail) {
        const chips = within(rail).getAllByRole('button');
        expect(chips).toHaveLength(g.pages.length);
        expect(chips[0]).toBePressed();
        await user.click(chips.at(-1)!);
        expect(within(rail).getAllByRole('button').at(-1)).toBePressed();
        expect(heading()).toHaveTextContent(g.title);
      }
      await user.click(settings().getByRole('button', { name: 'Back to settings' }));
      // Back on the list, at the row it came from.
      expect(row(new RegExp(`^${g.n} `))).toHaveFocus();
    }
  });

  it('Back goes up one page at a time, whichever chip is open', async () => {
    const { user } = await open();
    await user.click(row(/Multiview/));
    await user.click(settings().getByRole('button', { name: 'More director settings' }));
    expect(heading()).toHaveTextContent('Director');
    expect(settings().getByRole('button', { name: 'Back to Multiview' })).toBeInTheDocument();
    expect(back()).toBe(true);
    expect(heading()).toHaveTextContent('Multiview');
    expect(back()).toBe(true);
    expect(heading()).toHaveTextContent('Settings');
    await user.click(row(/General/));
    await user.click(settings().getByRole('button', { name: 'Favorites' }));
    // Escape is the same as Back.
    await user.keyboard('{Escape}');
    expect(heading()).toHaveTextContent('Settings');
    expect(back()).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  });

  it('✕ closes it from any page', async () => {
    const { user } = await open();
    await user.click(row(/Playback Phone/));
    await user.click(settings().getByRole('button', { name: 'Close settings' }));
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Live' })).toBeInTheDocument();
  });

  it('has no switch for the desktop’s player on any page (SPEC open call 2)', async () => {
    const { user } = await open();
    const seen: string[] = [];
    for (const g of SETTINGS_GROUPS) {
      await user.click(row(new RegExp(`^${g.n} `)));
      const rail = settings().queryByRole('region', { name: `${g.title} settings` });
      const chips = rail
        ? within(rail)
            .getAllByRole('button')
            .map((b) => b.textContent!)
        : [null];
      for (const chip of chips) {
        if (chip) await user.click(settings().getByRole('button', { name: chip }));
        seen.push(dialog().textContent ?? '');
      }
      await user.click(settings().getByRole('button', { name: 'Back to settings' }));
    }
    expect(seen).toHaveLength(SETTINGS_GROUPS.flatMap((g) => g.pages).length);
    for (const text of seen) expect(text).not.toMatch(/mpv|Breaks & display/i);
  });

  it('Live & Scores has Data and Timing, and no Baseball page (ez-089)', async () => {
    const { user } = await open();
    await user.click(row(/^02 /));
    const rail = settings().getByRole('region', { name: 'Live & Scores settings' });
    expect(
      within(rail)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Data', 'Timing']);
    expect(settings().queryByRole('switch', { name: /No-hit watch|Pitching changes/ })).toBeNull();
  });

  it('General has the Dynamic background switch (ez-026)', async () => {
    const { user, bridge } = await open();
    await user.click(row(/General/));
    const dynamic = settings().getByRole('switch', { name: /^Dynamic background/ });
    expect(dynamic).toBeChecked();
    await user.click(dynamic);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ dynamicBackground: false });
    await waitFor(() => expect(dynamic).not.toBeChecked());
    expect(document.querySelector('.bgd')).toBeNull();
  });

  it('Playback has the Keep the screen on switch, shared with the desktop (ez-055)', async () => {
    const { user, bridge } = await open();
    await user.click(row(/Playback Phone/));
    const awake = settings().getByRole('switch', { name: /^Keep the screen on/ });
    expect(awake).toBeChecked();
    await user.click(awake);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ keepAwake: false });
    await waitFor(() => expect(awake).not.toBeChecked());
  });

  it('Multiview has a layout for each way the phone is held, the same as in Controls (ez-040)', async () => {
    const { user } = await open();
    await user.click(row(/Multiview/));
    const layout = (held: string) => within(settings().getByRole('radiogroup', { name: `Layout ${held}` }));
    expect(layout('upright').getByRole('radio', { name: 'Auto layout' })).toBeChecked();
    expect(layout('upright').getAllByRole('radio')).toHaveLength(3);
    expect(layout('sideways').getByRole('radio', { name: 'Auto layout' })).toBeChecked();
    expect(layout('sideways').getAllByRole('radio')).toHaveLength(6);
    expect(layout('sideways').getByRole('radio', { name: 'Two by one' })).toBeInTheDocument();
    expect(layout('upright').queryByRole('radio', { name: 'Two by one' })).toBeNull();
    await user.click(layout('sideways').getByRole('radio', { name: 'Focus' }));
    await user.click(layout('upright').getByRole('radio', { name: 'Two by two' }));
    expect(saved()).toMatchObject({ layouts: { portrait: 'grid', landscape: 'focus' } });
    await user.click(tabs().getByRole('button', { name: /Multiview/ }));
    await user.click(screen.getByRole('button', { name: /^Tile 1:/ }));
    await user.click(screen.getByRole('button', { name: 'Controls' }));
    expect(screen.getByRole('radio', { name: 'Two by two' })).toBeChecked();
  });

  it('Multiview has the Focus on one game switch, shared with the desktop (ez-080)', async () => {
    const { user, bridge } = await open();
    await user.click(row(/Multiview/));
    const focus = settings().getByRole('switch', { name: /^Focus on one game/ });
    expect(focus).toBeChecked();
    await user.click(focus);
    expect(bridge.saveSettings).toHaveBeenCalledWith({ autoLayoutFocus: false });
    await waitFor(() => expect(focus).not.toBeChecked());
  });

  it('the scorebug switch takes the score off the pictures', async () => {
    const { user } = await open();
    const bug = settings().getByRole('switch', { name: /^Lower-third scorebug/ });
    expect(bug).toBeChecked();
    await user.click(bug);
    expect(bug).not.toBeChecked();
    expect(saved()).toMatchObject({ scorebug: false });
    await user.click(tabs().getByRole('button', { name: /Multiview/ }));
    const wall = document.querySelector('.m-wall')!;
    expect(wall.querySelectorAll('.m-tile')).toHaveLength(2);
    expect(wall.querySelector('.m-bug .tm')).toBeNull();
    // Heard, it still says the score.
    expect(screen.getByRole('button', { name: /^Tile 1:.*17/ })).toBeInTheDocument();
  });

  it('the Sources card counts what there is, again when its page is left', async () => {
    const bridge = mockBridge(board());
    let state: SourcesState = { sources: [], tiles: [], entries: [] };
    vi.mocked(bridge.listSources).mockImplementation(async () => state);
    const { user } = await open(undefined, bridge);
    expect(await settings().findByText('None added yet')).toBeInTheDocument();
    await user.click(row(/Add-on sources/));
    expect(heading()).toHaveTextContent('Sources');
    state = { ...state, entries: [entry] };
    await user.click(settings().getByRole('button', { name: 'Back to settings' }));
    expect(await settings().findByText('1 connected · 6 channels')).toBeInTheDocument();
    expect(row(/Add-on sources/)).toHaveFocus();
  });

  it('Notifications asks the phone for its permission, and says how it stands', async () => {
    const { media, sent } = android({ notifications: 'denied' });
    const { user } = await open(media);
    await waitFor(() => expect(row(/Notifications/)).toHaveTextContent('Playback not allowed'));
    await user.click(row(/Notifications/));
    await user.click(settings().getByRole('button', { name: 'Allow the playback notification' }));
    expect(sent).toContainEqual({ type: 'request_notifications' });
    await waitFor(() =>
      expect(settings().queryByRole('button', { name: 'Allow the playback notification' })).toBeNull(),
    );
    await user.click(settings().getByRole('button', { name: 'Back to settings' }));
    expect(row(/Notifications/)).toHaveTextContent(/Playback allowed$/);
  });

  it('Notifications follows the answer to the prompt, and the phone’s own settings (ez-077)', async () => {
    const { media, emit } = android({ notifications: 'prompt' });
    // The plugin answers while the prompt is still up, so its reply can't know the choice yet.
    vi.mocked(media.command).mockImplementation(async (c) =>
      parseNativeState({ notifications: c.type === 'request_notifications' ? 'denied' : 'prompt' }),
    );
    const { user } = await open(media);
    await user.click(row(/Notifications/));
    const allow = 'Allow the playback notification';
    await user.click(await settings().findByRole('button', { name: allow }));
    expect(settings().getByRole('button', { name: allow })).toBeInTheDocument();
    // Allowed in the prompt: the app resumes and the plugin says so.
    emit({ type: 'notifications', state: 'granted' });
    expect(settings().queryByRole('button', { name: allow })).toBeNull();
    // Turned off in the phone's settings meanwhile.
    emit({ type: 'notifications', state: 'denied' });
    expect(settings().getByRole('button', { name: allow })).toBeInTheDocument();
  });

  it('About says what the score reader sends to Google (ez-077)', async () => {
    const { user } = await open();
    await user.click(row(/About/));
    const said = settings().getByText(/Google ML Kit/);
    expect(said).toHaveTextContent(/reads pictures of your streams on this phone/);
    expect(said).toHaveTextContent(/sends Google usage and performance metrics/);
    expect(said).toHaveTextContent(/installation ID/);
  });

  it('Notifications says when there is nothing to show', async () => {
    const { user } = await open();
    await user.click(row(/Notifications/));
    expect(settings().queryByText(/is off \(Playback › Phone\)/)).toBeNull();
    // A browser has no such permission to ask for.
    expect(settings().queryByRole('button', { name: /^Allow/ })).toBeNull();
    await user.click(settings().getByRole('button', { name: 'Back to settings' }));
    await user.click(row(/Playback Phone/));
    await user.click(settings().getByRole('switch', { name: /^Keep playing in the background/ }));
    await user.click(settings().getByRole('button', { name: 'Back to settings' }));
    await user.click(row(/Notifications/));
    expect(settings().getByText(/is off \(Playback › Phone\)/)).toBeInTheDocument();
  });

  it('the small window shows the game alone, and the page is there again after it', async () => {
    const { media, emit } = android();
    const { user } = await open(media);
    await user.click(row(/General/));
    emit({ type: 'pip', active: true });
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    expect(document.querySelector('.m-stage')).not.toHaveAttribute('inert');
    // Back belongs to the app under the small window.
    expect(back()).toBe(false);
    emit({ type: 'pip', active: false });
    expect(heading()).toHaveTextContent('General');
  });
});
