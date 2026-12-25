import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { game, liveBrk, tile } from '../test/fixtures';
import type { GameView } from '../types';
import { BreakNote, PlayerBar, PlayerSwitches, ScoreCard } from './Player';

const NOW = new Date(2026, 11, 24, 12, 0).getTime();
const g = (over: Partial<GameView> = {}) =>
  game('g1', {
    clockLabel: 'Q3 4:21',
    situationLabel: '3rd & 4 · CWT 32',
    startsAt: NOW - 3_600_000,
    ...over,
  });

describe('the bar over the picture (ez-033)', () => {
  type Props = ComponentProps<typeof PlayerBar>;
  const bar = (over: Partial<Props> = {}) => {
    const p: Props = {
      t: tile(0, 'g1'),
      g: g(),
      now: NOW,
      directorOn: true,
      backTo: 'Live',
      onBack: vi.fn(),
      onMore: vi.fn(),
      onPip: null,
      ...over,
    };
    render(<PlayerBar {...p} />);
    return { p, user: userEvent.setup() };
  };
  const line = () => document.querySelector('.m-ptab-t small');

  it('has the game, its clock and its tile, and neither the score nor the down', () => {
    bar();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('CWT at IWS');
    expect(line()).toHaveTextContent('Q3 4:21 · T1');
    expect(document.querySelector('.m-ptab')).not.toHaveTextContent(/17|20|3rd/);
  });

  it.each<[string, Partial<Props>, RegExp]>([
    [
      'a commercial',
      { t: tile(0, 'g1', { brk: { ...liveBrk, state: 'break', since: NOW - 19_000 } }) },
      /^Break · 0:19 · T1/,
    ],
    ['a final', { g: g({ status: 'final' }) }, /^Final · T1/],
    ['a game to come', { g: g({ status: 'scheduled', startsAt: NOW + 5_400_000 }) }, /^Starts 1:30\sPM · T1/],
    ['the clock on the picture', { t: tile(0, 'g1', { screenClock: 'Q3 4:18' }) }, /^Q3 4:18 · T1/],
  ])('%s: says that instead', (_, over, words) => {
    bar(over);
    expect(line()).toHaveTextContent(words);
  });

  it('goes back, and opens the tile’s menu', async () => {
    const { p, user } = bar();
    await user.click(screen.getByRole('button', { name: 'Back to Live' }));
    expect(p.onBack).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'More for tile 1, CWT–IWS' }));
    expect(p.onMore).toHaveBeenCalledWith(0);
    // Only a phone that has it.
    expect(screen.queryByRole('button', { name: 'Picture-in-picture' })).toBeNull();
  });

  it('has picture-in-picture on a phone that has it', async () => {
    const { p, user } = bar({ onPip: vi.fn() });
    await user.click(screen.getByRole('button', { name: 'Picture-in-picture' }));
    expect(p.onPip).toHaveBeenCalledOnce();
  });

  it('names a channel, and says Player when nothing is on', () => {
    bar({
      t: tile(2, 'none', { gameId: null, source: { ...tile(0, 'g1').source!, label: 'Demo Sports 1' } }),
      g: undefined,
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Demo Sports 1');
  });
});

describe('the score under the picture (ez-033)', () => {
  const card = (over: Partial<GameView> = {}, redZone = false) => {
    render(<ScoreCard g={g(over)} t={tile(0, 'g1', { redZone })} />);
    return screen.getByRole('region', { name: 'CWT–IWS score' });
  };

  it('has both teams, the score and the situation once, and no clock', () => {
    const el = card();
    expect(within(el).getByText('Coldwater Tech')).toBeInTheDocument();
    expect(within(el).getByText('Ironwood State')).toBeInTheDocument();
    expect(el.querySelector('.big')).toHaveTextContent('17 – 20');
    expect(within(el).getAllByText('3rd & 4 · CWT 32')).toHaveLength(1);
    expect(el).not.toHaveTextContent('4:21');
  });

  it('a team without a short name has its full one', () => {
    const team = g().away;
    expect(card({ away: { ...team, shortName: '' } })).toHaveTextContent('Coldwater Tech');
  });

  it('the red zone is red, as on the picture', () => {
    const pill = card({}, true).querySelector('.m-pill');
    expect(pill).toHaveClass('red');
    expect(pill).toHaveTextContent('▲ 3rd & 4 · CWT 32');
  });

  it('both teams’ chances fill one bar', () => {
    card({ homeWp: 0.43 });
    const bar = screen.getByRole('img', { name: 'Win probability CWT 57%, IWS 43%' });
    expect(bar.querySelector('b')).toHaveStyle({ width: '57%' });
  });

  it.each<[string, Partial<GameView>]>([
    ['before the start', { status: 'scheduled' }],
    ['with a score the stream has not shown', { scorePending: true }],
  ])('%s there is no score', (_, over) => {
    expect(card({ ...over, situationLabel: '' }).querySelector('.big')).toHaveTextContent(/^–$/);
  });

  it('without chances from the feed there is no bar', () => {
    card({ homeWp: null });
    expect(screen.queryByRole('img', { name: /Win probability/ })).toBeNull();
  });
});

describe('the switches and the break note (ez-033)', () => {
  const setup = (over: Partial<ComponentProps<typeof PlayerSwitches>> = {}) => {
    const p = { directorOn: true, onDirector: vi.fn(), heard: 'PGM', muted: false, onMute: vi.fn(), ...over };
    render(<PlayerSwitches {...p} />);
    return { p, user: userEvent.setup() };
  };

  it('turn the director off and the sound off', async () => {
    const { p, user } = setup();
    const director = screen.getByRole('button', { name: 'Director on' });
    expect(director).toBePressed();
    await user.click(director);
    expect(p.onDirector).toHaveBeenCalledExactlyOnceWith(false);
    await user.click(screen.getByRole('button', { name: 'Audio · PGM. Mute all streams' }));
    expect(p.onMute).toHaveBeenCalledOnce();
  });

  it('say so when they are off', () => {
    setup({ directorOn: false, muted: true });
    expect(screen.getByRole('button', { name: 'Director off' })).not.toBePressed();
    expect(screen.getByRole('button', { name: 'Audio · Muted. Unmute all streams' })).toBeInTheDocument();
  });

  it('a commercial says what the sound does; its It’s back is on the picture', () => {
    const { rerender } = render(
      <BreakNote t={tile(0, 'g1', { brk: { ...liveBrk, state: 'break', muted: true } })} />,
    );
    expect(screen.getByText('Auto-muted · the sound comes back on its own')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<BreakNote t={tile(0, 'g1')} />);
    expect(screen.queryByText(/Auto-muted/)).toBeNull();
  });
});
