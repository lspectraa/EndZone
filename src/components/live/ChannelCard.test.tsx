import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { channelLight } from '../../lib/channels';
import { game } from '../../test/fixtures';
import type { GameView, LinearChannel } from '../../types';
import { ChannelCard } from './ChannelCard';
import type { ChannelRow } from './ChannelGrid';

const { config } = vi.hoisted(() => ({ config: { schedule: 'games_feed' } }));
vi.mock('../../lib/liveConfig', async () => {
  const actual = await vi.importActual<typeof import('../../lib/liveConfig')>('../../lib/liveConfig');
  return {
    ...actual,
    get CHANNEL_SCHEDULE_SOURCE() {
      return config.schedule;
    },
  };
});

const team = (abbr: string, name: string) => ({
  id: abbr.toLowerCase(),
  abbr,
  name,
  color: '#336699',
  rank: null,
});
const now = game('now', { away: team('NRD', 'North Ridge'), home: team('SVL', 'Southvale') });
const later = game('later', {
  status: 'scheduled',
  away: team('PCR', 'Pinecrest'),
  home: team('RVB', 'Riverbend'),
});

const channel = (over: Partial<LinearChannel> = {}): LinearChannel => ({
  id: 'hn',
  type: 'tv',
  name: 'Harbor Network',
  description: 'League & regional',
  manifestUrl: 'https://example.invalid/h',
  ...over,
});
const row = (over: Partial<ChannelRow> = {}, ch: Partial<LinearChannel> = {}): ChannelRow => ({
  channel: channel(ch),
  key: 'k',
  status: 'live',
  now,
  ...over,
});
const IDLE: Partial<ChannelRow> = { status: 'unknown', now: undefined };

type CardProps = Parameters<typeof ChannelCard>[0];
function show(over: Partial<CardProps> = {}) {
  const calls = {
    onPin: vi.fn(),
    onWatch: vi.fn(),
    onMultiview: vi.fn(),
    onOpen: vi.fn<(game: GameView) => void>(),
  };
  const ui = (more: Partial<CardProps> = {}) => (
    <ul>
      <ChannelCard
        row={row()}
        pinned={false}
        inGrid={false}
        pending={false}
        busy={false}
        {...calls}
        {...over}
        {...more}
      />
    </ul>
  );
  const { rerender } = render(ui());
  return { ...calls, again: (more: Partial<CardProps>) => rerender(ui(more)) };
}
const card = () => screen.getByRole('listitem');
const button = (name: string | RegExp) => within(card()).getByRole('button', { name });
const bay = () => [...card().querySelectorAll('.ch-bay > *')].map((el) => el.textContent);
const mark = () => card().querySelector<HTMLElement>('.ch-crest .lg')!;

afterEach(() => {
  config.schedule = 'games_feed';
});

describe('channel card, desktop (ez-030)', () => {
  it('shows the light, the callsign with its family, what is on and next, then its two buttons', () => {
    show({ row: row({ next: later }) });
    expect(card()).toHaveClass('ch-card');
    expect(card()).not.toHaveClass('is-idle', 'is-phone', 'is-bare');
    expect(card().querySelector('.ch-pill')).toHaveTextContent('Live');
    expect(within(card()).getByText('Harbor Network')).toHaveAttribute('title', 'Harbor Network');
    expect(within(card()).getByText('League & regional')).toBeInTheDocument();
    expect(bay()).toEqual(['Live North Ridge at Southvale', 'Next Pinecrest at Riverbend']);
    // Pin at the top, then the games, then Multiview left of Watch: the tab order is the drawing's.
    const names = within(card())
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(names).toEqual([
      'Pin Harbor Network',
      'Live North Ridge at Southvale',
      'Next Pinecrest at Riverbend',
      'Add Harbor Network to Multiview',
      'Watch Harbor Network',
    ]);
    for (const b of [button(/^Pin/), button(/^Add/), button(/^Watch/)]) expect(b).toHaveClass('fbtn');
  });

  it('the state pill is not read twice: the schedule says it in words', () => {
    show();
    expect(card().querySelector('.ch-state')).toHaveAttribute('aria-hidden', 'true');
  });

  it('nothing live: the light goes down, a next game still shows, and Watch stays', () => {
    const { again } = show({ row: row({ status: 'later', now: undefined, next: later }) });
    expect(card()).toHaveClass('is-idle');
    expect(card().querySelector('.ch-pill')).toHaveTextContent('Nothing live');
    expect(bay()).toEqual(['Nothing live', 'Next Pinecrest at Riverbend']);
    again({ row: row(IDLE) });
    expect(bay()).toEqual(['Nothing live', 'No more today']);
    expect(card().querySelectorAll('.ch-game')).toHaveLength(0);
    expect(button('Watch Harbor Network')).toBeEnabled();
    expect(button('Add Harbor Network to Multiview')).toBeEnabled();
  });

  it('without a schedule source there is no light and no lines, only the callsign and its buttons', () => {
    config.schedule = 'off';
    show({ row: row(IDLE) });
    expect(card()).toHaveClass('is-bare');
    expect(card().querySelector('.ch-state')).toBeNull();
    expect(card().querySelector('.ch-bay')).toBeNull();
    expect(within(card()).getAllByRole('button')).toHaveLength(3);
  });

  it('a game line opens that game, not the channel', async () => {
    const user = userEvent.setup();
    const { onOpen, onWatch } = show({ row: row({ next: later }) });
    await user.click(button('Next Pinecrest at Riverbend'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(later);
    // Enter on a control inside belongs to that control, not to the card.
    fireEvent.keyDown(button('Live North Ridge at Southvale'), { key: 'Enter' });
    expect(onWatch).not.toHaveBeenCalled();
  });

  it('lights the glass with the channel’s own colour', () => {
    show();
    const { hue, sat } = channelLight('Harbor Network');
    expect(card().style.getPropertyValue('--ch-hue')).toBe(String(hue));
    expect(card().style.getPropertyValue('--ch-sat')).toBe(`${sat}%`);
  });

  it('leaves out a family line that only repeats the name', () => {
    show({ row: row({}, { description: '' }) });
    expect(card().querySelector('.ch-call small')).toBeNull();
  });

  it('is one stop: Enter and Space watch it, and do nothing while a stream is being found', () => {
    const { onWatch, again } = show();
    const li = screen.getByRole('listitem', { name: 'Harbor Network' });
    expect(li).toHaveAttribute('tabindex', '0');
    expect(li).toHaveAttribute('data-focus-card');
    fireEvent.keyDown(li, { key: 'Enter' });
    fireEvent.keyDown(li, { key: ' ' });
    expect(onWatch).toHaveBeenCalledTimes(2);
    again({ busy: true });
    fireEvent.keyDown(li, { key: 'Enter' });
    expect(onWatch).toHaveBeenCalledTimes(2);
  });

  it('pins with R3 or a click; a controller’s stick walks past the pin', async () => {
    const user = userEvent.setup();
    const { onPin, again } = show();
    const pin = button('Pin Harbor Network');
    expect(pin).toHaveAttribute('data-pad-pin');
    expect(pin).toHaveAttribute('data-pad-skip');
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    await user.click(pin);
    expect(onPin).toHaveBeenCalledOnce();
    again({ pinned: true });
    expect(button('Unpin Harbor Network')).toHaveAttribute('aria-pressed', 'true');
    expect(card()).toHaveClass('is-pinned');
  });

  it('has the controller’s hints under the buttons, for the eye only', () => {
    show();
    const hints = card().querySelector('.ch-hints')!;
    expect(hints).toHaveAttribute('aria-hidden', 'true');
    expect([...hints.children].map((el) => el.textContent)).toEqual(['A Watch', 'Hold A Options', 'R3 Pin']);
  });
});

describe('channel card: the crest', () => {
  it('shows the cached logo, and the monogram when it is missing or fails to load', () => {
    const { again } = show({ row: row({}, { logo: 'data:image/png;base64,AAAA' }) });
    expect(mark()).toHaveAttribute('data-mark', 'logo');
    fireEvent.error(mark().querySelector('img')!);
    expect(mark()).toHaveAttribute('data-mark', 'monogram');
    expect(mark()).toHaveTextContent('HN');
    again({ row: row({}, { logo: null }) });
    expect(mark().querySelector('img')).toBeNull();
    expect(mark()).toHaveTextContent('HN');
  });

  it('never fetches a logo from the network: only the shell’s cache is shown', () => {
    show({ row: row({}, { logo: 'https://logos.example.org/hn.png' }) });
    expect(card().querySelector('img')).toBeNull();
    expect(mark()).toHaveAttribute('data-mark', 'monogram');
  });
});

describe('channel card: Multiview and Watch', () => {
  it('adds the channel, and says it is on the grid once it is', async () => {
    const user = userEvent.setup();
    const { onMultiview, onWatch, again } = show();
    const add = button('Add Harbor Network to Multiview');
    expect(add).toHaveTextContent('Multiview');
    await user.click(add);
    again({ inGrid: true });
    const on = button('In Grid: remove Harbor Network from Multiview');
    expect(on).toHaveTextContent('In Grid');
    expect(on).toHaveClass('is-in');
    await user.click(on);
    expect(onMultiview).toHaveBeenCalledTimes(2);
    expect(onWatch).not.toHaveBeenCalled();
  });

  it('while its stream is found, Watch says so and both buttons wait', () => {
    show({ pending: true, busy: true });
    expect(card()).toHaveClass('is-pending');
    const watch = button('Finding a stream for Harbor Network');
    expect(watch).toHaveTextContent('Finding a stream');
    expect(watch).toBeDisabled();
    expect(button('Add Harbor Network to Multiview')).toBeDisabled();
  });

  it('while another channel is found, only a tile’s removal can be pressed', () => {
    const { again } = show({ busy: true });
    expect(card()).not.toHaveClass('is-pending');
    expect(button('Watch Harbor Network')).toBeDisabled();
    expect(button('Add Harbor Network to Multiview')).toBeDisabled();
    again({ inGrid: true });
    expect(button(/^In Grid/)).toBeEnabled();
    expect(button('Watch Harbor Network')).toBeDisabled();
  });

  it('a pre-start game on the schedule does not hold a network back (ez-035)', () => {
    const soon = { ...later, startsAt: Date.now() + 3600_000 };
    show({ row: row({ status: 'later', now: undefined, next: soon }) });
    expect(button('Watch Harbor Network')).toBeEnabled();
    expect(button('Add Harbor Network to Multiview')).toBeEnabled();
  });

  it('has no Multiview button where there is no multiview to add to', () => {
    show({ onMultiview: undefined });
    expect(within(card()).queryByRole('button', { name: /Multiview/ })).toBeNull();
  });
});

describe('channel card, phone (ez-030)', () => {
  it('has one schedule line: the game now, else the next one, else why there is none', () => {
    const { again } = show({ phone: true, row: row({ next: later }) });
    expect(card()).toHaveClass('is-phone');
    expect(bay()).toEqual(['Live North Ridge at Southvale']);
    again({ row: row({ status: 'later', now: undefined, next: later }) });
    expect(bay()).toEqual(['Next Pinecrest at Riverbend']);
    again({ row: row({ status: 'none', now: undefined }) });
    expect(bay()).toEqual(['Nothing listed today']);
    again({ row: row(IDLE) });
    expect(bay()).toEqual(['Schedule not known']);
  });

  it('uses the phone’s buttons; Multiview is a sign with its words in the label', async () => {
    const user = userEvent.setup();
    const { onMultiview, onPin, again } = show({ phone: true });
    const add = button('Add Harbor Network to Multiview');
    expect(add).toHaveClass('m-btn', 'xs');
    expect(add).toHaveTextContent('');
    expect(add.querySelector('svg')).not.toBeNull();
    await user.click(add);
    expect(onMultiview).toHaveBeenCalledOnce();
    again({ inGrid: true });
    expect(button('In Grid: remove Harbor Network from Multiview')).toHaveClass('is-in');
    expect(button('Pin Harbor Network')).toHaveClass('m-ib');
    await user.click(button('Pin Harbor Network'));
    expect(onPin).toHaveBeenCalledOnce();
    again({ pending: true, busy: true });
    expect(button('Finding Harbor Network')).toHaveTextContent('…');
  });

  it('is not a stop itself, has no controller hints, and starts its name at full size', () => {
    show({ phone: true });
    expect(card()).not.toHaveAttribute('tabindex');
    expect(card()).not.toHaveAttribute('data-focus-card');
    expect(card().querySelector('.ch-hints')).toBeNull();
    expect(within(card()).getByText('Harbor Network')).toHaveAttribute('data-fit', '0');
  });
});
