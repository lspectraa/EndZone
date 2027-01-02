import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { playoffs, SERIES_GAME } from '../../test/playoffs';
import type { DataStatus, PlayoffView, Sport } from '../../types';
import { BracketRoundList, type BracketActions } from './BracketBoard';
import { NoPlayoffs, PlayoffLine, PlayoffNotes, PlayoffTree, type Playoffs } from './Playoffs';

// Fictional placeholder data only.
const NOW = 1_000_000;
const DOWN: DataStatus = {
  kind: 'offline',
  severity: 'warning',
  title: 'Offline',
  message: 'Scores are from 3 minutes ago.',
  retryInMs: null,
  dataAgeMs: 180_000,
  actions: [],
};

const actions = (): BracketActions => ({
  games: [SERIES_GAME],
  isOpen: () => false,
  isFinding: () => false,
  show: vi.fn(),
  open: vi.fn(),
});
const of = (view: PlayoffView): Playoffs => ({
  sport: view.sport,
  label: 'NBA',
  view,
  bracket: view.bracket,
  onSport: vi.fn(),
  onRetry: vi.fn(),
});
const tree = (sport: Sport, preview: 'demo' | 'projected' = 'demo', short = false) => {
  const act = actions();
  render(<PlayoffTree playoffs={of(playoffs(sport, preview))} now={NOW} actions={act} short={short} />);
  return { act, user: userEvent.setup() };
};
const round = (name: string) => screen.getByRole('region', { name });
const cards = (name: string) => within(round(name)).getAllByRole('listitem');
const scores = (card: HTMLElement) => [...card.querySelectorAll('.bk-score')].map((s) => s.textContent);

describe('a league of series (ez-091)', () => {
  it('has the games won as its score, how long a series is, and the points of the game that is on', () => {
    tree('basketball');
    expect(round('Play-In').querySelector('h3')).toHaveTextContent('Play-InOne game');
    expect(round('First Round').querySelector('h3')).toHaveTextContent('First RoundBest of 7');
    const on = cards('First Round')[0]!;
    expect(scores(on)).toEqual(['1', '3']);
    expect(on).toHaveTextContent('Game 5 · Q3 4:21East');
    expect(on).toHaveTextContent('QUG 91, FOG 88');
  });

  it('opens the page of the game that is on, and Watch puts that game on', async () => {
    const { act, user } = tree('basketball');
    await user.click(screen.getByRole('button', { name: /^First Round, East: Quarry Grove 1, Foxglove/ }));
    expect(act.open).toHaveBeenCalledExactlyOnceWith(SERIES_GAME);
    await user.click(screen.getByRole('button', { name: 'Watch: Quarry Grove, Foxglove Grove' }));
    expect(act.show).toHaveBeenCalledExactlyOnceWith(SERIES_GAME);
  });

  it('has the champion of a season that is over', () => {
    tree('baseball');
    expect(cards('World Series')[0]!.querySelector('[data-won]')).toHaveTextContent('Maple Ridge4');
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('is short where the columns are narrow', () => {
    tree('basketball', 'demo', true);
    expect(cards('First Round')[0]).toHaveTextContent('G5 · Q3 4:21');
  });
});

describe('a projection (ez-091)', () => {
  it('has seeds and no scores, and no game of it says that it is not scheduled', () => {
    tree('hockey');
    const first = cards('First Round')[0]!;
    expect([...first.querySelectorAll('.bk-seed')].map((s) => s.textContent)).toEqual(['M1', 'WC2']);
    expect(document.querySelectorAll('.bk-score')).toHaveLength(0);
    expect(document.body).not.toHaveTextContent('Not scheduled yet');
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('is marked Projected, with where its seeds are from and when', () => {
    render(<PlayoffLine {...of(playoffs('pro_football'))} />);
    expect(screen.getByText('Projected').parentElement).toHaveTextContent(
      /^Projected From the standings of \w{3} \d+, \d+:\d\d [AP]M$/,
    );
  });

  it('a real bracket is not, and says which season it is', () => {
    render(<PlayoffLine {...of(playoffs('baseball'))} />);
    expect(screen.queryByText('Projected')).toBeNull();
    expect(screen.getByText('2026 season · Champion: Maple Ridge')).toBeInTheDocument();
  });

  it('of 76 teams is a region at a time', async () => {
    const { user } = tree('college_basketball');
    const parts = screen.getByRole('group', { name: 'Part of the bracket' });
    expect(within(parts).getByRole('button', { name: 'Region 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(cards('First Round')).toHaveLength(8);
    await user.click(within(parts).getByRole('button', { name: 'Final Four' }));
    expect(screen.queryByRole('region', { name: 'First Round' })).toBeNull();
    expect(cards('Elite 8').map((c) => c.textContent)).toEqual([
      'Region 1TBDTBD',
      'Region 2TBDTBD',
      'Region 3TBDTBD',
      'Region 4TBDTBD',
    ]);
  });
});

describe('a round as a list (ez-091)', () => {
  it('has a list for each conference, under its name', () => {
    const bracket = playoffs('pro_football').bracket!;
    render(
      <BracketRoundList
        bracket={bracket}
        round={bracket.rounds[0]!}
        now={NOW}
        actions={actions()}
        projected
      />,
    );
    const sides = (card: HTMLElement) =>
      [...card.querySelectorAll('.bk-seed, .bk-name')].map((s) => s.textContent).join(' ');
    expect(cards('AFC').map(sides)).toEqual([
      '4 Lantern Point 5 Dune Mesa',
      '3 Maple Bay 6 Birch Falls',
      '2 Orchard Falls 7 Harbor Mesa',
    ]);
    expect(cards('NFC')).toHaveLength(3);
  });
});

describe('without all of a bracket (ez-091)', () => {
  it.each<[PlayoffView['state'], string, boolean]>([
    ['loading', 'Reading the bracket…', false],
    ['failed', 'The bracket could not be read.Check the connection, then try again.Try again', true],
    ['early', 'No games yet this season.A projected bracket shows here after the first ones.', false],
    ['none', 'No playoff bracket right now.', true],
    ['no_feed', 'Brackets come from live data.Turn on the ESPN site API in Settings to see them.', false],
  ])('%s says why, and has Try again where that helps', async (state, words, again) => {
    const onRetry = vi.fn();
    const view: PlayoffView = { sport: 'baseball', state, offSeason: false, partial: false };
    render(<NoPlayoffs view={view} onRetry={onRetry} status={null} />);
    expect(screen.getByRole('status')).toHaveTextContent(words);
    const button = screen.queryByRole('button', { name: 'Try again' });
    expect(button != null).toBe(again);
    if (button) {
      await userEvent.click(button);
      expect(onRetry).toHaveBeenCalledTimes(1);
    }
  });

  it('a failure says what the data feed’s trouble is', () => {
    const view: PlayoffView = { sport: 'baseball', state: 'failed', offSeason: false, partial: false };
    render(<NoPlayoffs view={view} onRetry={vi.fn()} status={DOWN} />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline. Scores are from 3 minutes ago.');
  });

  it('a part that could not be read is said over the rest, with Try again', async () => {
    const on = of(playoffs('hockey', 'partial'));
    render(<PlayoffNotes playoffs={on} games={[]} status={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Some of this could not be read');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(on.onRetry).toHaveBeenCalledTimes(1);
  });

  it('nothing is said over a real bracket that has everything', () => {
    const { container } = render(
      <PlayoffNotes playoffs={of(playoffs('basketball'))} games={[SERIES_GAME]} status={null} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
