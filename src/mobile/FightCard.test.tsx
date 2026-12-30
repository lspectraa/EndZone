import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardMoment } from '../bridge/demoCard';
import type { Bridge } from '../bridge';
import { NoNativeMedia } from '../bridge/mobileNative';
import { game, liveBrk, mockBridge, pflCard, slotsView, snapshot, tile, ufcCard } from '../test/fixtures';
import type { GameView, TileView, UiSnapshot } from '../types';
import { PhoneGameSheet } from './GameSheet';
import { PREFS_KEY } from './lib/prefs';
import { promotionText, scoreLine, sessionLine, statusLine, tileName } from './lib/view';
import { watchWords } from './lib/watch';
import { MobileApp } from './MobileApp';
import { MobileTile } from './MobileTile';

// MMA on the phone (ez-038): one card is one game, with its bouts on the page.

const NOW = new Date(2026, 11, 26, 12).getTime();
const HOUR = 3_600_000;
const UFC = 'UFC 900: Alder vs. Marchetti';
const PFL = 'PFL Port Alder: Vance vs. Adeyemi';
const card = (moment: CardMoment, over: Partial<GameView> = {}) => ufcCard(moment, over, NOW);

beforeEach(() => {
  for (const key of ['endzone.live.addAtStart', PREFS_KEY, 'endzone.live.view']) localStorage.removeItem(key);
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => void vi.useRealTimers());

describe('MMA on the phone’s game board', () => {
  const board = (games: GameView[], now = NOW): UiSnapshot => ({
    ...snapshot(),
    mode: 'live',
    now,
    games: [...games, game('on0', { startsAt: NOW - 60_000 })],
    tiles: [tile(0, 'on0', { featured: true, audible: true })],
    featured: 0,
    audioTile: 0,
    scores: [],
    slots: slotsView([90], [0]),
  });
  async function setup(first: UiSnapshot) {
    const bridge = mockBridge(first);
    let send: (s: UiSnapshot) => void = () => undefined;
    (bridge as { subscribe: Bridge['subscribe'] }).subscribe = vi.fn((cb: (s: UiSnapshot) => void) => {
      send = cb;
      cb(first);
      return () => undefined;
    });
    vi.mocked(bridge.watchGame).mockResolvedValue(1);
    const user = userEvent.setup();
    render(<MobileApp bridge={bridge} media={new NoNativeMedia()} />);
    await screen.findByRole('navigation', { name: 'Main' });
    const push = async (s: UiSnapshot) => {
      act(() => send(s));
      await act(async () => undefined);
    };
    return { bridge, user, push };
  }
  const allGames = () => within(screen.getByRole('region', { name: 'All games' }));
  const names = () =>
    allGames()
      .getAllByRole('listitem')
      .map((el) => el.querySelector('.m-tv-n')?.textContent);

  it('narrows to the UFC and PFL cards with one chip, and has a section for them by league', async () => {
    const { user } = await setup(board([card('round'), pflCard(NOW)]));
    const chips = within(screen.getByRole('group', { name: 'Sport' }));
    await user.click(chips.getByRole('button', { name: 'MMA' }));
    await user.click(screen.getByRole('button', { name: 'All games' }));
    expect(names()).toEqual([UFC, PFL]);
    const [live, later] = allGames().getAllByRole('listitem');
    expect(live!.querySelector('.mq-bout')).toHaveTextContent('R2 3:14Okonkwo vs. Carvalho');
    expect(live!.querySelector('.mq-lg')).toHaveTextContent('UFC');
    expect(live!.querySelector('.mq-sc, .mq-time')).toBeNull();
    expect(later!.querySelector('.mq-lg')).toHaveTextContent('PFL');
    expect(later!.querySelector('.mq-when')).toHaveTextContent(/^5:00\sPM$/);
    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    const sheet = within(screen.getByRole('dialog', { name: 'Filters' }));
    const pick = (group: string, name: string) =>
      user.click(within(sheet.getByRole('group', { name: group })).getByRole('button', { name }));
    await pick('Sport', 'All');
    await pick('Group by', 'League');
    await user.click(sheet.getByRole('button', { name: 'Done' }));
    const heads = allGames().getAllByRole('heading', { level: 2 });
    expect(heads.map((h) => h.textContent)).toEqual(['NCAA Football', 'MMA']);
    const mma = within(screen.getByRole('region', { name: 'MMA' })).getAllByRole('listitem');
    expect(mma).toHaveLength(2);
  });

  it('leads with the card while it is the program, and opens its page', async () => {
    const s = board([card('round')]);
    const { user } = await setup({
      ...s,
      tiles: [tile(0, 'on0', { audible: true }), tile(1, 'demo-ufc', { featured: true })],
      featured: 1,
    });
    const hero = screen.getByRole('article', { name: 'Featured: UFC 900' });
    expect(hero.querySelector('.bb-match')).toHaveTextContent(`Details for UFC 900: ${UFC}`);
    expect(hero.querySelector('.bb-bout')).toHaveTextContent('R2 3:14');
    expect(hero.querySelector('.bb-names')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Bouts: UFC 900' }));
    expect(hero.querySelector('.bb-names')).toHaveTextContent('Maya Okonkwo 11-2-0Ines Carvalho 13-4-0');
    // The space is outside, so a long name puts the whole record on the next line.
    expect(hero.querySelector('.bb-rec')!.textContent).toBe('11-2-0');
    expect(hero.querySelector('.bb-score')).toBeNull();
    expect(hero).not.toHaveTextContent(/Tied|undefined/);
    await user.click(within(hero).getByRole('button', { name: /^Details for UFC 900/ }));
    expect(screen.getByRole('dialog', { name: UFC })).toBeInTheDocument();
  });

  it('Watch opens Multiview, never a player of its own', async () => {
    const s = board([card('round')]);
    const { bridge, user } = await setup({
      ...s,
      tiles: [tile(0, 'on0', { featured: true, audible: true }), tile(1, 'demo-ufc')],
      slots: slotsView([90, 40], [0, 1]),
    });
    await user.click(screen.getByRole('button', { name: 'All games' }));
    await user.click(allGames().getByRole('button', { name: 'Watch UFC 900, on screen' }));
    expect(bridge.command).toHaveBeenLastCalledWith({ type: 'feature', tile: 1 });
    const stage = screen.getByRole('main', { name: 'Multiview' });
    expect(stage.querySelector('.m-wall [data-tile="1"]')).toBeInTheDocument();
    expect(screen.queryByRole('main', { name: 'Player' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.m-page')).toBeNull();
  });

  it('can’t be watched before the card starts, and can from then on (ez-035)', async () => {
    const soon = card('soon');
    const { bridge, user, push } = await setup(board([soon]));
    await user.click(screen.getByRole('button', { name: 'All games' }));
    expect(
      allGames().getByRole('button', { name: /^Add feed at game start: UFC 900, 1:30\sPM$/ }),
    ).toBeEnabled();
    expect(allGames().queryByRole('button', { name: /^Watch UFC 900/ })).toBeNull();
    await user.click(allGames().getByRole('button', { name: /^Details for UFC 900/ }));
    const page = () => within(screen.getByRole('dialog', { name: UFC }));
    expect(page().getByRole('button', { name: /^Starts 1:30\sPM: UFC 900$/ })).toBeDisabled();
    // The card's start is the first prelim's. The main card is two hours after it.
    const [first, last] = [soon.fightCard!.bouts[0]!, soon.fightCard!.bouts.at(-1)!];
    expect([first.startsAt, last.startsAt]).toEqual([soon.startsAt, soon.startsAt! + 2 * HOUR]);
    await push(board([soon], soon.startsAt!));
    await user.click(page().getByRole('button', { name: 'Watch UFC 900, auto-find a stream' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('demo-ufc');
  });

  it('can be watched ahead of its start once a bout is on', async () => {
    const { bridge, user } = await setup(board([card('walkouts', { startsAt: NOW + HOUR })]));
    await user.click(screen.getByRole('button', { name: 'All games' }));
    await user.click(allGames().getByRole('button', { name: 'Watch UFC 900, auto-find a stream' }));
    expect(bridge.watchGame).toHaveBeenCalledExactlyOnceWith('demo-ufc');
  });

  it('stars the two of the main event from its menu, and no one who is not announced', async () => {
    const nobody = { id: '', name: 'TBD', abbr: 'TBD', color: '#8b95a7', rank: null };
    const { user } = await setup(board([card('round', { home: nobody })]));
    await user.click(screen.getByRole('button', { name: 'All games' }));
    await user.click(allGames().getByRole('button', { name: 'More for UFC 900' }));
    const menu = within(screen.getByRole('dialog', { name: 'More for UFC 900' }));
    const stars = menu.getAllByRole('button', { name: /Favorite/ });
    expect(stars).toHaveLength(1);
    expect(stars[0]).toHaveTextContent('Favorite Rio Alder');
    expect(stars[0]).toHaveTextContent('Follow them in Your teams');
  });
});

describe('the phone page of a card', () => {
  async function show(g: GameView, over: Partial<ComponentProps<typeof PhoneGameSheet>> = {}) {
    const onToggleTeam = vi.fn();
    const props = {
      game: g,
      snap: snapshot({ now: NOW, games: [g], tiles: [], scores: [] }),
      bridge: { gameDetail: vi.fn(() => Promise.resolve(null)) } as unknown as Bridge,
      onClose: vi.fn(),
      onToggleTeam,
      ...over,
    };
    render(<PhoneGameSheet {...props} />);
    await act(async () => undefined);
    const page = screen.getByRole('dialog', { name: g.fightCard!.name });
    return { page, onToggleTeam, user: userEvent.setup() };
  }
  const row = (page: HTMLElement, name: string) =>
    within(page).getAllByText(name).at(-1)!.closest<HTMLElement>('li')!;

  it('lists every bout with its records, its round or its result, and a star for each fighter', async () => {
    const { page, onToggleTeam, user } = await show(card('round'));
    expect([...page.querySelectorAll('.fc h3')].map((el) => el.textContent)).toEqual([
      'Main card',
      'Prelims',
    ]);
    expect(page.querySelectorAll('.fc-bout')).toHaveLength(10);
    expect(page.querySelector('.mu-bout')).toHaveTextContent("R2 3:14Women's Flyweight");
    expect(row(page, 'Rio Alder')).toHaveTextContent('24-3-0');
    expect(row(page, 'Rio Alder')).toHaveTextContent(/Main event\s· Title fight\s· Lightweight\s· 5\srounds/);
    expect(row(page, 'Jonah Pike')).toHaveTextContent('Submission · R1 3:07');
    const now = page.querySelectorAll('[aria-current]');
    expect(now).toHaveLength(1);
    expect(now[0]).toBe(row(page, 'Maya Okonkwo'));
    await user.click(within(page).getByRole('button', { name: 'Favorite Bruno Castilho' }));
    expect(onToggleTeam).toHaveBeenCalledExactlyOnceWith({
      id: 'bruno-castilho',
      name: 'Bruno Castilho',
      abbr: 'Castilho',
      sport: 'mma',
    });
    // Twenty stars in the rows, and not the two of the main event a second time above them.
    expect(within(page).getAllByRole('button', { name: /^Favorite / })).toHaveLength(20);
    expect(page.querySelector('.m-gchip')).toBeNull();
    expect(page).not.toHaveTextContent(/Tied|undefined|null|NaN/);
    // Nothing says the numbers are missing: the feed has none for a card.
    expect(page.querySelector('.mu-none')).toBeNull();
  });

  it('has the winner once it is over, and gives nothing away while the stream is behind', async () => {
    const done = await show(card('final'));
    expect(done.page.querySelector('.mu-bout')).toHaveTextContent('FinalKO/TKO · R4 3:41');
    expect(done.page.querySelector('.mu-rec .mu-won')).toHaveTextContent('Winner');
    cleanup();
    const { page } = await show(card('hidden'));
    expect(page).toHaveTextContent('The bouts show here once your stream catches up.');
    expect(page.querySelector('.fc .mu-chip, .mu-won, [data-lost], [aria-current]')).toBeNull();
    expect(page).not.toHaveTextContent(/KO\/TKO|Submission|Decision|Draw/);
  });
});

describe('a card on the phone’s tiles', () => {
  const noop = () => undefined;
  const tileProps = (
    t: TileView,
    over: Partial<ComponentProps<typeof MobileTile>> = {},
  ): ComponentProps<typeof MobileTile> => ({
    tile: t,
    game: card('round'),
    role: 'grid',
    position: 0,
    listening: false,
    now: NOW,
    masterVolume: 100,
    masterMuted: false,
    sampleMs: null,
    maxHeight: null,
    pinned: false,
    promoted: false,
    bare: false,
    directorOn: true,
    crop: null,
    captions: false,
    listenTo: null,
    onTap: noop,
    onLongPress: noop,
    onItsBack: noop,
    onKeep: noop,
    onRemove: noop,
    onNotBreak: noop,
    onAudio: noop,
    onListen: noop,
    onSources: noop,
    onFrame: async () => undefined,
    onPlaybackFailed: async () => undefined,
    onStreamError: noop,
    ...over,
  });
  const bug = () => [...document.querySelectorAll('.m-bug > *')].map((el) => el.lastChild?.textContent);

  it('the bug has the two in the bout, its clock and what it counts for, and no score', () => {
    render(<MobileTile {...tileProps(tile(1, 'demo-ufc'), { role: 'main' })} />);
    expect(document.querySelector('.m-bug')).toHaveAttribute('data-card');
    expect(bug()).toEqual(['Okonkwo', 'Carvalho', 'R2 3:14', 'Main card']);
    expect(document.querySelector('.m-bug s')).toBeNull();
  });

  it('a card that is over says who won, on the bug and on its Final card', () => {
    const over = tile(1, 'demo-ufc', { brk: { ...liveBrk, state: 'final', muted: true } });
    render(<MobileTile {...tileProps(over, { role: 'main', game: card('final') })} />);
    const [alder, marchetti] = document.querySelectorAll('.m-bug .tm');
    expect(alder).toHaveTextContent(/AlderW$/);
    expect(alder).not.toHaveClass('trail');
    expect(marchetti).toHaveTextContent(/Marchetti$/);
    expect(marchetti).toHaveClass('trail');
    const final = document.querySelector('.ov.fin')!;
    expect(final).toHaveAccessibleName(/^Tile 2 final: UFC 900: Alder vs\. Marchetti, Alder won/);
    expect(final.querySelector('.fmid')).toHaveTextContent('Alder won');
    expect(final.querySelector('.sc')).toBeNull();
  });
});

describe('a card in one line', () => {
  const t = tile(1, 'demo-ufc');

  it('is named by its short name, and its bout is its status', () => {
    expect(tileName(t, card('round'))).toBe('UFC 900');
    expect(scoreLine(card('round'))).toBe('UFC 900');
    expect(statusLine(card('round'), t, NOW)).toBe('R2 3:14 · Okonkwo vs. Carvalho');
    expect(statusLine(card('gap'), t, NOW)).toBe('Intermission · next: Lindqvist vs. Papadimitriou');
    expect(statusLine(game('g', { status: 'intermission' }), t, NOW)).toBe('Intermission');
    expect(statusLine(card('hidden'), t, NOW)).toBe('');
  });

  it('the media notification changes with the bout and not with the clock', () => {
    expect(sessionLine(card('round'), t)).toBe('Okonkwo vs. Carvalho · Live');
    expect(sessionLine(card('gap'), t)).toBe('Intermission · next: Lindqvist vs. Papadimitriou');
    expect(sessionLine(card('hidden'), t)).toBe('Live');
    expect(sessionLine(card('final'), t)).toBe('Final');
  });

  it('its button says Results once it is over, not Box score', () => {
    const final = { kind: 'details', final: true } as const;
    expect(watchWords(final, card('final'), NOW)).toMatchObject({
      main: 'Results',
      name: 'Results for UFC 900',
    });
    expect(watchWords(final, game('g'), NOW).main).toBe('Box score');
  });

  it('a cut away from it is undone by the card’s name', () => {
    const snap = { games: [card('round'), game('g1')], tiles: [tile(0, 'g1'), t] };
    const cut = { id: 1, at: NOW, incoming: 0, outgoing: 1, kind: 'margin' as const };
    expect(promotionText(cut, snap)).toEqual({
      text: 'Director: CWT–IWS in, UFC 900 out',
      keep: 'Keep UFC 900',
    });
  });
});
