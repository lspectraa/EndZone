import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { game, liveBrk, tile } from '../test/fixtures';
import type { GameView, TileView } from '../types';
import { MobileTile } from './MobileTile';

const noop = () => undefined;

type Props = ComponentProps<typeof MobileTile>;

function props(t: TileView, over: Partial<Props> = {}): Props {
  return {
    tile: t,
    game: game(t.gameId ?? 'g1'),
    role: 'grid',
    position: 0,
    listening: false,
    now: 48_000,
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
    onSwapLive: noop,
    onRemove: noop,
    onNotBreak: noop,
    onAudio: noop,
    onListen: noop,
    onSources: noop,
    onFrame: async () => undefined,
    onPlaybackFailed: async () => undefined,
    onStreamError: noop,
    ...over,
  };
}

const fin = { ...liveBrk, state: 'final' as const, muted: true };

describe('the score bug (ez-040)', () => {
  const bug = () => [...document.querySelectorAll('.m-bug > *')].map((el) => el.className.split(' ')[0]);
  const main = (over: Partial<GameView>, more: Partial<Props> = {}, t = tile(1, 'g1', { featured: true })) =>
    render(<MobileTile {...props(t, { role: 'main', game: game('g1', over), ...more })} />);

  it('has the teams and the clock on a football game, and nothing else', () => {
    main({ sport: 'college_football', situationLabel: '3rd & 4 · CWT 45' });
    expect(bug()).toEqual(['tm', 'tm', 'clk']);
    expect(document.querySelector('.m-bug .air')).toBeNull();
    expect(document.querySelector('.m-bug')).not.toHaveTextContent('PGM');
    expect(document.querySelector('.m-bug')).not.toHaveTextContent('3rd & 4');
  });

  it('leaves the down and distance out of the NFL too', () => {
    main({ sport: 'pro_football', situationLabel: '4th & 1 · IWS 2' });
    expect(document.querySelector('.m-bug .dd')).toBeNull();
  });

  it.each([
    ['college_football', 'main'],
    ['college_football', 'bench'],
    ['college_football', 'grid'],
    ['pro_football', 'main'],
    ['pro_football', 'grid'],
  ] as const)('keeps the %s game clock on a %s tile', (sport, role) => {
    render(
      <MobileTile
        {...props(tile(1, 'g1', { featured: true }), {
          role,
          game: game('g1', { sport, clockLabel: 'Q2 1:17', situationLabel: '3rd & 4 · CWT 45' }),
        })}
      />,
    );
    expect(document.querySelector('.m-bug .clk')).toHaveTextContent('Q2 1:17');
    expect(document.querySelector('.m-bug')).not.toHaveTextContent('3rd & 4');
  });

  it('keeps the football clock when the scorebug is off', () => {
    main({ sport: 'college_football', clockLabel: 'Q2 1:17' }, { scorebug: false });
    expect(document.querySelector('.m-bug .clk')).toHaveTextContent('Q2 1:17');
    expect(document.querySelectorAll('.m-bug .tm')).toHaveLength(0);
  });

  it('sideways, a small tile still shows the clock, scores and matchup', () => {
    render(
      <MobileTile
        {...props(tile(1, 'g1'), {
          role: 'grid',
          landscape: true,
          game: game('g1', {
            sport: 'baseball',
            clockLabel: 'Bot 8',
            situationLabel: '2 outs · Runner on 3rd',
            awayScore: 3,
            homeScore: 5,
          }),
        })}
      />,
    );
    expect(document.querySelector('.m-bug .clk')).toHaveTextContent('Bot 8');
    expect([...document.querySelectorAll('.m-bug .tm s')].map((el) => el.textContent)).toEqual(['3', '5']);
    expect(document.querySelector('.m-bug')).toHaveTextContent('CWT');
    expect(document.querySelector('.m-bug .dd')).toHaveTextContent('2 outs · Runner on 3rd');
  });

  it('keeps the situation of a sport that has no down', () => {
    main({ sport: 'baseball', situationLabel: '2 outs · Runner on 3rd' });
    expect(document.querySelector('.m-bug .dd')).toHaveTextContent('2 outs · Runner on 3rd');
  });

  it.each(['main', 'bench', 'grid'] as const)('never has the tile’s number (%s)', (role) => {
    main({ awayScore: 21, homeScore: 24, clockLabel: 'Half' }, { role }, tile(6, 'g1', { featured: true }));
    expect(document.querySelector('.m-bug .num')).toBeNull();
    expect(document.querySelector('.m-bug')).not.toHaveTextContent('7');
  });

  it('has no PGM chip on a lone game or among others', () => {
    main({}, { bare: true });
    expect(document.querySelector('.m-bug .air')).toBeNull();
    expect(document.querySelector('.m-bug')).not.toHaveTextContent('PGM');
    expect(document.querySelectorAll('.m-bug .tm')).toHaveLength(2);
  });
});

describe('a game the director just brought in (ez-040)', () => {
  it('has the way back on its own picture, and no message at the bottom', () => {
    const onKeepOut = vi.fn();
    const onTap = vi.fn();
    const over = { promoted: true, keep: 'Keep MVU–GBU', onKeepOut, onTap };
    const { rerender } = render(<MobileTile {...props(tile(0, 'g1'), over)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep MVU–GBU' }));
    expect(onKeepOut).toHaveBeenCalledOnce();
    expect(onTap).not.toHaveBeenCalled();
    rerender(<MobileTile {...props(tile(0, 'g1'), { ...over, keep: null })} />);
    expect(screen.queryByRole('button', { name: /^Keep/ })).toBeNull();
    expect(document.querySelector('.m-stamp')).toHaveTextContent('Director · in');
  });
});

describe('the scorebug switch (ez-033)', () => {
  it('off, a tile has no score; a football clock stays and there is no PGM chip', () => {
    render(<MobileTile {...props(tile(2, 'g1', { featured: true }), { role: 'main', scorebug: false })} />);
    expect(document.querySelector('.m-bug')).toHaveTextContent(/^Q4 2:11$/);
    expect(document.querySelector('.m-bug')).not.toHaveTextContent('PGM');
    expect(document.querySelectorAll('.m-bug .tm')).toHaveLength(0);
    // A screen reader is told the score either way.
    expect(screen.getByRole('button', { name: /^Tile 3:.*17/ })).toBeInTheDocument();
  });

  it('off, another football tile still shows the game clock', () => {
    render(<MobileTile {...props(tile(2, 'g1'), { scorebug: false })} />);
    expect(document.querySelector('.m-bug .clk')).toHaveTextContent('Q4 2:11');
    expect(document.querySelectorAll('.m-bug .tm')).toHaveLength(0);
  });

  it('off, another tile of a sport that is not football has nothing over its picture', () => {
    render(
      <MobileTile
        {...props(tile(2, 'g1'), { scorebug: false, game: game('g1', { sport: 'baseball' }) })}
      />,
    );
    expect(document.querySelector('.m-bug')).toBeNull();
  });
});

describe('MobileTile', () => {
  it('compact final countdown', () => {
    render(
      <MobileTile
        {...props(tile(0, 'g1', { source: null, brk: fin, closesAt: 300_000, closeTotalMs: 300_000 }), {
          game: game('g1', { status: 'final' }),
        })}
      />,
    );
    expect(screen.getByText('Final · 4:12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close now, tile 1' })).toBeInTheDocument();
  });

  it('a kept final on a small tile can still be closed', () => {
    const onRemove = vi.fn();
    render(
      <MobileTile
        {...props(tile(2, 'g1', { source: null, brk: fin, kept: true, audible: true }), {
          game: game('g1', { status: 'final' }),
          role: 'bench',
          onRemove,
        })}
      />,
    );
    expect(screen.getByText(/Final · kept/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close, tile 3' }));
    expect(onRemove).toHaveBeenCalledWith(2);
  });

  it.each([
    ['halftime', { state: 'halftime' as const }, 'Halftime'],
    ['intermission', { state: 'intermission' as const }, 'Intermission'],
    ['delay', { state: 'delay' as const }, 'Weather delay'],
    ['commercial', { state: 'break' as const }, 'Commercial break'],
    ['halftime break', { state: 'break' as const, halftime: true }, 'Halftime'],
  ])('a %s gets the break band with It’s back', (_k, brk, title) => {
    const onItsBack = vi.fn();
    render(
      <MobileTile
        {...props(tile(1, 'g1', { brk: { ...liveBrk, ...brk, muted: true, since: 0 } }), {
          role: 'main',
          onItsBack,
        })}
      />,
    );
    expect(screen.getByText(title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'It’s back, tile 2' }));
    expect(onItsBack).toHaveBeenCalledWith(1);
  });

  it('marks a commercial tile so the picture can dim, and a pinned one stays marked pinned', () => {
    const brk = { ...liveBrk, state: 'break' as const, muted: true, since: 0 };
    const { rerender } = render(<MobileTile {...props(tile(0, 'g1', { brk }))} />);
    const el = document.querySelector('.m-tile')!;
    expect(el).toHaveClass('is-break');
    expect(el).not.toHaveClass('is-pinned');
    rerender(<MobileTile {...props(tile(0, 'g1', { brk }), { pinned: true })} />);
    expect(document.querySelector('.m-tile')).toHaveClass('is-break', 'is-pinned');
  });

  it('the break band keeps It’s back and has no Listen button', () => {
    const brk = { ...liveBrk, state: 'break' as const, muted: true, since: 0 };
    render(
      <MobileTile
        {...props(tile(0, 'g1', { brk }), {
          role: 'main',
          listenTo: { tile: 3, label: 'ERU–LKS' },
        })}
      />,
    );
    expect(screen.getByRole('button', { name: /It’s back/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Listen to ERU/ })).toBeNull();
  });

  it('a likely break has Not a break, big or small; the sound stays on', () => {
    const onNotBreak = vi.fn();
    const brk = { ...liveBrk, state: 'likely_break' as const, chip: 'Likely break · picture changed' };
    const { unmount } = render(
      <MobileTile {...props(tile(0, 'g1', { brk }), { role: 'main', onNotBreak })} />,
    );
    expect(screen.getByText(/picture changed · sound stays on/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not a break, tile 1' }));
    expect(onNotBreak).toHaveBeenCalledWith(0);
    unmount();
    render(<MobileTile {...props(tile(1, 'g1', { brk }), { role: 'grid', onNotBreak })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Likely break on tile 2. Not a break' }));
    expect(onNotBreak).toHaveBeenCalledWith(1);
  });

  it('has no audio chip on the picture: the Multiview controls handle audio', () => {
    const t = tile(0, 'g1', { audible: true });
    render(<MobileTile {...props(t, { role: 'main', listening: true, directorOn: false })} />);
    expect(document.querySelector('.m-aud, .m-audb')).toBeNull();
    expect(screen.queryByRole('button', { name: /Press to mute|Listen to tile/ })).toBeNull();
  });

  it('carries the Picture choice for the crop rules', () => {
    const { container } = render(<MobileTile {...props(tile(0, 'g1'), { crop: '43' })} />);
    expect(container.querySelector('.m-tile')).toHaveAttribute('data-crop', '43');
  });

  it('letting go after touch and hold does not press what the hold opened (ez-025)', () => {
    vi.useFakeTimers();
    try {
      const pressed = vi.fn();
      const onLongPress = vi.fn();
      render(
        <>
          <MobileTile {...props(tile(0, 'g1'), { onLongPress })} />
          <button type="button" onClick={pressed}>
            In the menu
          </button>
        </>,
      );
      const picture = screen.getByRole('button', { name: /^Tile 1:/ });
      const item = screen.getByRole('button', { name: 'In the menu' });
      const hold = () => {
        fireEvent.pointerDown(picture);
        act(() => vi.advanceTimersByTime(500));
      };
      hold();
      expect(onLongPress).toHaveBeenCalledWith(0);
      // The menu is under the finger now: the release and its click land there.
      fireEvent.pointerUp(item);
      fireEvent.click(item, { detail: 1 });
      expect(pressed).not.toHaveBeenCalled();
      // The next press is a real one,
      fireEvent.pointerDown(item);
      fireEvent.click(item, { detail: 1 });
      expect(pressed).toHaveBeenCalledTimes(1);
      // also when the phone sent no click after the hold, and for a key.
      hold();
      fireEvent.pointerUp(item);
      fireEvent.click(item, { detail: 0 });
      expect(pressed).toHaveBeenCalledTimes(2);
      fireEvent.pointerDown(item);
      fireEvent.click(item, { detail: 1 });
      expect(pressed).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hold on a tile that leaves meanwhile opens nothing (ez-025)', () => {
    vi.useFakeTimers();
    try {
      const onLongPress = vi.fn();
      const { unmount } = render(<MobileTile {...props(tile(0, 'g1'), { onLongPress })} />);
      fireEvent.pointerDown(screen.getByRole('button', { name: /^Tile 1:/ }));
      unmount();
      vi.advanceTimersByTime(1_000);
      expect(onLongPress).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
