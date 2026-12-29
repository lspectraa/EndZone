import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardMoment } from '../../bridge/demoCard';
import type { Bridge } from '../../bridge/types';
import { game, pflCard, ufcCard } from '../../test/fixtures';
import type { Bout, GameView } from '../../types';
import { Home } from '../Home';
import { ItemMenuHost } from '../ItemMenu';
import { GameCard } from './GameCard';
import { GameRow } from './GameRow';
import { GameSheet } from './GameSheet';

// MMA on the desktop (ez-038): one card is one game, with its bouts on the page.

const noop = () => undefined;
const NOW = new Date(2026, 11, 26, 12).getTime();
const UFC = 'UFC 900: Alder vs. Marchetti';
const PFL = 'PFL Port Alder: Vance vs. Adeyemi';
const card = (moment: CardMoment, over: Partial<GameView> = {}) => ufcCard(moment, over, NOW);
const pfl = () => pflCard(NOW);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => void vi.useRealTimers());

describe('MMA on the Live board', () => {
  const board = (games: GameView[], over: Partial<Parameters<typeof Home>[0]> = {}) => {
    const gameDetail = vi.fn(() => Promise.resolve(null));
    const props = {
      games,
      onPlay: vi.fn(),
      onWatch: noop,
      onToggleTeam: vi.fn(),
      bridge: { gameDetail } as unknown as Bridge,
      ...over,
    };
    render(<Home {...props} />);
    return { props, gameDetail, user: userEvent.setup() };
  };
  const allGames = () => within(screen.getByRole('region', { name: 'All games' }));

  it('has a section with the UFC card and the PFL card, and a chip for each', async () => {
    const { user } = board([game('g1'), card('round'), pfl()]);
    const heads = () =>
      allGames()
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent);
    expect(heads()).toEqual(['NCAA Football 1 game · 1 live', 'MMA UFC and PFL · 2 games · 1 live']);
    const sports = within(screen.getByRole('group', { name: 'Sport' }));
    await user.click(sports.getByRole('button', { name: 'MMA, 2 games, 1 live' }));
    expect(heads()).toEqual(['MMA UFC and PFL · 2 games · 1 live']);
    const names = () =>
      allGames()
        .getAllByRole('listitem')
        .map((el) => el.getAttribute('aria-label'));
    expect(names()).toEqual([UFC, PFL]);
    await user.click(screen.getByRole('button', { name: 'PFL' }));
    expect(names()).toEqual([PFL]);
    await user.click(screen.getByRole('button', { name: 'UFC' }));
    expect(names()).toEqual([UFC]);
  });

  it('leads with the card: its bout, the clock, both records and the main card under it', async () => {
    const { gameDetail, user } = board([card('round')]);
    const hero = screen.getByRole('article', { name: `Top pick: ${UFC}` });
    expect(hero.querySelector('.bb-match')).toHaveTextContent('Okonkwovs.Carvalho');
    expect(hero.querySelector('.bb-bout')).toHaveTextContent('R2 3:14');
    expect(hero.querySelector('.bb-names')).toHaveTextContent('Maya Okonkwo 11-2-0Ines Carvalho 13-4-0');
    // The space is outside, so a long name puts the whole record on the next line.
    expect(hero.querySelector('.bb-rec')!.textContent).toBe('11-2-0');
    expect(hero.querySelector('.bb-where')).toHaveTextContent('Top pick · UFC 900');
    expect(hero.querySelector('.bb-venue')).toHaveTextContent('Harborview Arena · Port Alder');
    expect(hero.querySelector('.hd')).toBeNull();
    expect(hero.querySelector('.bb-copy .act')).toBeTruthy();
    expect(hero).not.toHaveTextContent('Main card');
    expect(hero.querySelector('.bb-situ')).toBeNull();
    // Nothing that only a game with a score has, and no page of numbers is asked for.
    expect(hero.querySelector('.bb-score, .sbar, .fwp')).toBeNull();
    expect(hero).not.toHaveTextContent(/Tied|undefined/);
    await user.click(screen.getByRole('button', { name: 'Bouts' }));
    expect(gameDetail).not.toHaveBeenCalled();
    expect(document.getElementById('hero-numbers')).not.toHaveTextContent('Harborview Arena · Port Alder');
    const bouts = within(screen.getByRole('region', { name: 'Bouts' }));
    expect(bouts.getByRole('heading', { name: 'Main card' })).toBeInTheDocument();
    expect(bouts.getAllByRole('listitem')).toHaveLength(5);
    expect(bouts.getByRole('button', { name: `Full card: ${UFC}` })).toBeInTheDocument();
  });

  it('before the start it is the main event, and it can’t be watched until the card starts (ez-035)', async () => {
    const { user, props } = board([card('soon')]);
    const hero = within(screen.getByRole('article', { name: `Up next: ${UFC}` }));
    expect(hero.getByText('Rio Alder')).toHaveTextContent('Rio Alder 24-3-0');
    expect(
      hero.getByRole('button', { name: /^Starts 1:30\sPM: UFC 900: Alder vs\. Marchetti$/ }),
    ).toBeDisabled();
    expect(hero.queryByRole('button', { name: `Watch ${UFC}` })).toBeNull();
    const tile = within(allGames().getByRole('listitem', { name: UFC }));
    expect(tile.getByRole('button', { name: /^Starts .*UFC 900/ })).toBeDisabled();
    await user.click(tile.getByRole('button', { name: `Open ${UFC}` }));
    expect(props.onPlay).not.toHaveBeenCalled();
    const page = within(screen.getByRole('dialog', { name: UFC }));
    expect(page.getByRole('button', { name: /^Starts 1:30\sPM$/ })).toBeDisabled();
  });

  it.each<[string, GameView]>([
    // The prelims open the card. The main card is two hours later, and that is not the start.
    ['at the start of the card, before the feed says a bout is on', card('soon', { startsAt: NOW })],
    ['early, once a bout is on', card('walkouts', { startsAt: NOW + 3_600_000 })],
    ['between two bouts', card('gap', { startsAt: NOW + 3_600_000 })],
  ])('can be watched %s', async (_, g) => {
    const { user, props } = board([g]);
    await user.click(allGames().getByRole('button', { name: `Watch ${UFC}` }));
    expect(props.onPlay).toHaveBeenCalledWith([g]);
  });

  it('is a favorite’s card when the fighter is anywhere on it', async () => {
    const ash = { id: 'ash-whitlock', name: 'Ash Whitlock', abbr: 'Whitlock', sport: 'mma' };
    const { user } = board([game('g1'), card('round')], { favorites: [ash] });
    const yours = within(screen.getByRole('region', { name: 'Your teams' }));
    expect(yours.getAllByRole('listitem').map((el) => el.getAttribute('aria-label'))).toContain(UFC);
    // The page has the star of every fighter, so theirs can be taken off again.
    await user.click(allGames().getByRole('button', { name: `Open ${UFC}` }));
    const page = within(screen.getByRole('dialog', { name: UFC }));
    expect(page.getByRole('button', { name: 'Unfavorite Ash Whitlock' })).toBePressed();
  });

  it('keeps both names of a main event that has not been announced', () => {
    const error = vi.spyOn(console, 'error');
    const nobody = { id: '', name: 'TBD', abbr: 'TBD', color: '#8b95a7', rank: null };
    board([card('soon', { away: nobody, home: nobody })]);
    expect(document.querySelector('.bb-names')).toHaveTextContent(/^TBD.*TBD/);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('the card as a tile', () => {
  const tile = (g: GameView) => {
    render(
      <ItemMenuHost>
        <ul>
          <GameCard
            game={g}
            tile={undefined}
            selected={false}
            pending={false}
            favorites={[]}
            now={NOW}
            onPlay={noop}
            onToggleSelect={noop}
            onGoWatch={noop}
            onOpen={noop}
          />
        </ul>
      </ItemMenuHost>,
    );
    const el = screen.getByRole('listitem', { name: UFC });
    const text = (sel: string) => el.querySelector(sel)?.textContent ?? null;
    return {
      el,
      slot: text('.mq-bout'),
      status: text('.mq-pill'),
      line: text('.mq-sub .mq-reason, .mq-rest'),
    };
  };

  it.each<[CardMoment, string | null, string]>([
    ['hidden', null, 'Live'],
    ['walkouts', 'WalkoutsLindqvist vs. Papadimitriou', 'Live'],
    ['round', 'R2 3:14Okonkwo vs. Carvalho', 'Live'],
    ['gap', 'Up nextLindqvist vs. Papadimitriou', 'Intermission'],
    ['title', 'R4 2:08Alder vs. Marchetti', 'Live'],
    ['final', 'Alder wonKO/TKO · R4 3:41', 'Final'],
  ])('%s: the bout is where a score would go', (moment, slot, status) => {
    const shown = tile(card(moment));
    expect(shown.slot).toBe(slot);
    expect(shown.status).toBe(status);
    expect(shown.el.querySelector('.mq-lg')).toHaveTextContent('UFC');
    expect(shown.el.querySelector('.mq-title')).toHaveTextContent(UFC);
    // No score, no "Coldwater at", and the clock is not there a second time.
    expect(shown.el.querySelector('.mq-sc, .mq-clk, .mq-live, .at')).toBeNull();
    expect(shown.el).not.toHaveTextContent(/Tied|undefined|null/);
  });

  it('says why to watch it, and that it is back when the next bout starts', () => {
    expect(tile(card('title')).el.querySelector('.mq-sub')).toHaveTextContent(
      'Title fight · Championship roundsBout 10 of 10',
    );
    cleanup();
    expect(tile(card('gap')).el.querySelector('.mq-sub')).toHaveTextContent(
      'Intermission · back when the next bout starts',
    );
  });

  it('is on the art with its date when it is weeks away', () => {
    const startsAt = new Date(2027, 0, 16, 15).getTime();
    const { el } = tile(card('soon', { startsAt }));
    expect(el.querySelector('.mq-when')).toHaveTextContent(/^Sat, Jan 16 · 3:00\sPM$/);
  });

  it('is one line in the rows view, with the bout and the card it belongs to', () => {
    const row = (g: GameView) => {
      const { unmount, container } = render(
        <ItemMenuHost>
          <GameRow
            game={g}
            tile={undefined}
            selected={false}
            pending={false}
            favorites={[]}
            now={NOW}
            onPlay={noop}
            onToggleSelect={noop}
            onGoWatch={noop}
            onOpen={noop}
          />
        </ItemMenuHost>,
      );
      const words = [...container.querySelectorAll('.grow > button:first-child > :not(.lg)')];
      const text = words.map((el) => el.textContent).filter(Boolean);
      unmount();
      return text;
    };
    expect(row(card('round'))).toEqual(['Okonkwo', 'vs.', 'Carvalho', 'R2 3:14', 'Live', 'UFC 900']);
    expect(row(card('final'))).toEqual(['Alder', 'vs.', 'Marchetti', 'Alder won', 'Final', 'UFC 900']);
    expect(row(card('soon'))).toEqual(['Alder', 'vs.', 'Marchetti', 'Upcoming', 'UFC 900']);
  });
});

describe('the page of a card', () => {
  async function show(g: GameView, over: Partial<Parameters<typeof GameSheet>[0]> = {}) {
    const onToggleTeam = vi.fn();
    const props = {
      game: g,
      watching: false,
      pending: false,
      channel: null,
      pinned: false,
      onClose: noop,
      onPlay: vi.fn(),
      onGoWatch: noop,
      onPin: null,
      bridge: { gameDetail: vi.fn(() => Promise.resolve(null)) } as unknown as Bridge,
      now: NOW,
      onToggleTeam,
      ...over,
    };
    render(<GameSheet {...props} />);
    await act(async () => undefined);
    const page = screen.getByRole('dialog', { name: g.fightCard!.name });
    const part = (name: string) => within(screen.getByRole('region', { name }));
    /** Every bout in a part: the two names with their records, and the two lines between them. */
    const bouts = (name: string) =>
      part(name)
        .getAllByRole('listitem')
        .map((li) => [...li.querySelectorAll('.fc-f p, .fc-mid > *')].map((el) => el.textContent));
    return { props, page, part, bouts, onToggleTeam, user: userEvent.setup() };
  }

  it('lists every bout by part, the biggest first, with records, round and result', async () => {
    const { page, bouts, part } = await show(card('round'));
    const titles = [...page.querySelectorAll('.fc h3')].map((el) => el.textContent);
    expect(titles).toEqual(['Main card', 'Prelims']);
    // Its start is the part's own: the prelims began four hours ago, the main card two hours later.
    expect(part('Main card').getByText(/bouts$/)).toHaveTextContent(/^10:00\sAM · 5 bouts$/);
    expect(part('Prelims').getByText(/bouts$/)).toHaveTextContent(/^8:00\sAM · 5 bouts$/);
    expect(bouts('Main card')).toEqual([
      [
        'Rio Alder24-3-0',
        'Luca Marchetti19-5-0',
        'vs.',
        'Main event\u00a0· Title fight\u00a0· Lightweight\u00a0· 5\u00a0rounds',
      ],
      [
        'Tomas Lindqvist17-4-1',
        'Nikos Papadimitriou21-6-0',
        'vs.',
        'Co-main event\u00a0· Middleweight\u00a0· 3\u00a0rounds',
      ],
      ['Maya Okonkwo11-2-0', 'Ines Carvalho13-4-0', 'R2 3:14', "Women's Flyweight"],
      ['Jonah Pike15-5-0', 'Kenji Morita18-7-1', 'Submission · R1 3:07', 'Bantamweight'],
      ['Cole Brandt12-3-0', 'Idris Halloran14-2-0', 'KO/TKO · R2 4:12', 'Welterweight'],
    ]);
    expect(bouts('Prelims').map((b) => b[2])).toEqual([
      'Decision',
      'Draw or no contest',
      'Submission · R1 3:07',
      'KO/TKO · R2 4:12',
      'Decision',
    ]);
  });

  it('marks the bout that is on and who won the ones that are over', async () => {
    const { page, part } = await show(card('round'));
    const now = [...page.querySelectorAll('[aria-current]')];
    expect(now).toHaveLength(1);
    expect(now[0]).toHaveTextContent('Maya Okonkwo');
    const pike = part('Main card').getByText('Jonah Pike').closest<HTMLElement>('li')!;
    const [won, lost] = [...pike.querySelectorAll<HTMLElement>('.fc-f')];
    expect(within(won!).getByText('Won')).toBeInTheDocument();
    expect(won).not.toHaveAttribute('data-lost');
    expect(within(lost!).queryByText('Won')).toBeNull();
    expect(lost).toHaveAttribute('data-lost');
    // A draw has neither.
    const nair = part('Prelims').getByText('Priya Nair').closest<HTMLElement>('li')!;
    expect(within(nair).queryByText('Won')).toBeNull();
    expect(nair.querySelector('[data-lost]')).toBeNull();
  });

  it('has the bout that is on in its head, with the card and where it is', async () => {
    const { page } = await show(card('round'));
    const head = page.querySelector<HTMLElement>('.gp-hero')!;
    expect(head).toHaveTextContent(UFC);
    expect(head.querySelector('.mu-bout')).toHaveTextContent("R2 3:14Women's Flyweight");
    expect(head).toHaveTextContent('Bout 8 of 10');
    expect(head).toHaveTextContent('Harborview Arena · Port Alder');
    expect(page.querySelector('.mu-score')).toBeNull();
    // The feed has no page of numbers for a card, so nothing says one is missing.
    expect(page.querySelector('.mu-none')).toBeNull();
  });

  it('names the winner of the main event once it is over', async () => {
    const { page } = await show(card('final'));
    expect(page.querySelector('.mu-bout')).toHaveTextContent('FinalKO/TKO · R4 3:41');
    const sides = [...page.querySelectorAll('.mu-rec')].map((el) => el.textContent);
    expect(sides).toEqual(['24-3-0Winner', '19-5-0']);
    expect(page.querySelector('[aria-current]')).toBeNull();
  });

  it('gives nothing away while the stream is behind the feed', async () => {
    const { page, bouts } = await show(card('hidden'));
    expect(page).toHaveTextContent('The bouts show here once your stream catches up.');
    expect(new Set([...bouts('Main card'), ...bouts('Prelims')].map((b) => b[2]))).toEqual(new Set(['vs.']));
    expect(page.querySelector('.fc .mu-chip, [data-lost], [aria-current]')).toBeNull();
  });

  it('has a star for each fighter a controller can reach, and none for one not announced', async () => {
    const { part, onToggleTeam, user } = await show(card('round'));
    const star = part('Prelims').getByRole('button', { name: 'Favorite Hana Kowal' });
    expect(star).not.toHaveAttribute('data-pad-skip');
    await user.click(star);
    expect(onToggleTeam).toHaveBeenCalledExactlyOnceWith({
      id: 'hana-kowal',
      name: 'Hana Kowal',
      abbr: 'Kowal',
      sport: 'mma',
    });
    cleanup();
    const other = await show(pfl());
    const teller = other.part('Main card').getByText('Marcus Teller').closest('li')!;
    expect(teller).toHaveTextContent('TBD');
    expect(within(teller).getAllByRole('button')).toHaveLength(1);
  });

  it('says a bout was called off, and what it was', async () => {
    const g = card('round');
    const bouts = g.fightCard!.bouts.map((b): Bout =>
      b.id.startsWith('Ash') ? { ...b, phase: 'called_off' } : b,
    );
    const page = await show({ ...g, fightCard: { ...g.fightCard!, bouts } });
    expect(page.bouts('Prelims')[4]!.slice(2)).toEqual(['Called off', 'Featherweight']);
  });
});
