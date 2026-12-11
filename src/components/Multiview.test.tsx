import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { Player } from '../players';
import { DOCK_IDLE_MS, useDockState } from '../lib/useDockState';
import { tileSize } from '../lib/multiview';
import { game, liveBrk, tile } from '../test/fixtures';
import type { DockProps } from './Dock';

// A fake player that records the gain the tile applies.
const players: { muted: boolean[]; volume: number[] }[] = [];
vi.mock('../players', async (orig) => {
  const real = await orig<typeof import('../players')>();
  return {
    ...real,
    createPlayer: (): Player => {
      const rec = { muted: [] as boolean[], volume: [] as number[] };
      players.push(rec);
      return {
        backend: 'hls',
        canReadFrames: false,
        isExternalWindow: false,
        attach: () => undefined,
        setMuted: (m: boolean) => void rec.muted.push(m),
        setVolume: (v: number) => void rec.volume.push(v),
        setQuality: () => undefined,
        destroy: () => undefined,
      };
    },
  };
});

const { Tile } = await import('./Tile');
const { HeadlineFiller } = await import('./news/HeadlineFiller');
const { BreakLowerThird, FinalCard, KeptFinalTag, AudioChip } = await import('./TileOverlays');
const { Dock, DockStrip } = await import('./Dock');
const { ShortcutsSheet } = await import('./ShortcutsSheet');
const { KEY, keyLabel } = await import('../lib/keyShortcuts');

const noop = () => undefined;
const big = tileSize(1200, 675);
const small = tileSize(340, 191);

const breakTile = (over = {}) =>
  tile(2, 'g3', {
    brk: {
      ...liveBrk,
      state: 'break',
      since: 0,
      muted: true,
      evidence: '94% sure · scorebug gone 3/3',
      countdown: 'Back in ~2:00',
      ...over,
    },
  });

describe('Break lower-third', () => {
  const show = (size = big, listen = { tile: 0, label: 'CWT–IWS' }) => {
    const onBack = vi.fn();
    const onListen = vi.fn();
    render(
      <BreakLowerThird
        tile={breakTile()}
        game={game('g3', { awayScore: 10, homeScore: 14 })}
        now={65_000}
        size={size}
        isAudioTile={false}
        heardTile={0}
        listen={listen}
        onBack={onBack}
        onListen={onListen}
      />,
    );
    return { onBack, onListen };
  };

  it('is a lower-third band with the held score, timer, meter and evidence', () => {
    show();
    const band = screen.getByRole('status', { name: /Tile 3/ });
    expect(band).toHaveClass('ov', 'bk');
    expect(band.querySelector('.l3scrim')).not.toBeNull();
    expect(band).toHaveAttribute('title', 'Muted · 94% sure · scorebug gone 3/3');
    expect(screen.getByRole('img', { name: 'Score held, CWT 10, IWS 14' })).toBeInTheDocument();
    expect(screen.getByText('1:05')).toBeInTheDocument();
    expect(band.querySelectorAll('.seg i')).toHaveLength(10);
    expect(screen.getByText(/muted · audio on T1/)).toBeInTheDocument();
  });

  it('offers It’s back and Listen', () => {
    const { onBack, onListen } = show();
    expect(screen.getByRole('button', { name: /It’s back/ })).toHaveAttribute('aria-keyshortcuts', KEY.back);
    fireEvent.click(screen.getByRole('button', { name: /It’s back/ }));
    expect(onBack).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Listen to\s*CWT–IWS/ }));
    expect(onListen).toHaveBeenCalledWith(0);
  });

  it('shrinks to one line on a compact tile: title, timer, It’s back', () => {
    show(small);
    const band = screen.getByRole('status', { name: /Tile 3/ });
    expect(band).toHaveClass('cmp');
    expect(band.querySelector('.held')).toBeNull();
    expect(band.querySelector('.meta')).toBeNull();
    expect(band.querySelector('.seg')).toBeNull();
    expect(within(band).getByRole('button', { name: 'It’s back' })).toBeInTheDocument();
    expect(within(band).queryByRole('button', { name: /Listen/ })).toBeNull();
  });
});

describe('Final card', () => {
  const g = game('g1', { status: 'final', clockLabel: 'FINAL', awayScore: 24, homeScore: 20 });
  const final = tile(0, 'g1', { brk: { ...liveBrk, state: 'final', muted: true } });

  it('countdown, Keep watching, Close now', () => {
    const onKeep = vi.fn();
    const onRemove = vi.fn();
    const closesAt = 300_000;
    render(
      <FinalCard
        tile={{ ...final, closesAt, closeTotalMs: 300_000 }}
        game={g}
        size={big}
        now={48_000}
        soundBack
        onKeep={onKeep}
        onRemove={onRemove}
      />,
    );
    // The label steps every 30 s and the per-second text is hidden, so nothing is read each second.
    const timer = screen.getByRole('timer', { name: 'Closes in 4:30 unless you keep watching' });
    expect(timer).toHaveAttribute('aria-live', 'off');
    expect(timer).toHaveTextContent('Closes in 4:12');
    expect(screen.queryByText(/under a minute/)).toBeNull();
    expect(screen.getByRole('button', { name: /^Keep watching/ })).toHaveAttribute(
      'aria-keyshortcuts',
      KEY.keep,
    );
    fireEvent.click(screen.getByRole('button', { name: /^Keep watching/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Close tile 1 now' }));
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Swap in a live game' })).toBeNull();
  });

  it('reads one line when a minute is left', () => {
    const tile = { ...final, closesAt: 300_000, closeTotalMs: 300_000 };
    const props = { tile, game: g, size: big, soundBack: false, onKeep: vi.fn(), onRemove: vi.fn() };
    const { rerender } = render(<FinalCard {...props} now={230_000} />);
    expect(screen.queryByText(/under a minute/)).toBeNull();
    rerender(<FinalCard {...props} now={241_000} />);
    expect(
      screen.getByText('Tile 1 final closes in under a minute unless you keep watching.'),
    ).toBeInTheDocument();
  });

  it('kept state', () => {
    const onClose = vi.fn();
    render(<KeptFinalTag soundOn compact={false} expanded onClose={onClose} />);
    expect(screen.getByText(/Keeping it open/)).toBeInTheDocument();
    expect(screen.getByText(/Countdown stopped/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('drops text that would clip and keeps the team logo', () => {
    const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const widths = { side: 220, logo: 84, score: 90, name: 180 };
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains('fside') ? widths.side : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        const el = this as HTMLElement;
        if (el.classList.contains('lg')) return widths.logo;
        if (el.classList.contains('sc')) return widths.score;
        if (el.classList.contains('nm')) return widths.name;
        return 0;
      },
    });
    const draw = () =>
      render(<FinalCard tile={final} game={g} size={big} soundBack={false} onKeep={noop} onRemove={noop} />);
    try {
      const clippedName = draw();
      expect(clippedName.container.querySelectorAll('.nm.off')).toHaveLength(2);
      expect(clippedName.container.querySelectorAll('.sc.off')).toHaveLength(0);
      expect(clippedName.container.querySelectorAll('.lg')).toHaveLength(2);
      clippedName.unmount();

      widths.side = 500;
      const roomy = draw();
      expect(roomy.container.querySelectorAll('.nm.off')).toHaveLength(0);
      expect(roomy.container.querySelector('.nm')).toHaveTextContent('Coldwater Tech');
      roomy.unmount();

      widths.side = 160;
      widths.score = 120;
      const clippedScore = draw();
      expect(clippedScore.container.querySelectorAll('.nm.off')).toHaveLength(2);
      expect(clippedScore.container.querySelectorAll('.sc.off')).toHaveLength(2);
      expect(clippedScore.container.querySelectorAll('.lg')).toHaveLength(2);
      clippedScore.unmount();
    } finally {
      if (client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', client);
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      if (offset) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', offset);
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth');
    }
  });

  it('tags a kept final as still streaming, with sound when it has it', () => {
    const { rerender, container } = render(<KeptFinalTag soundOn compact={false} />);
    expect(container).toHaveTextContent('Still streaming · postgame · sound on');
    rerender(<KeptFinalTag soundOn={false} compact={false} />);
    expect(container).not.toHaveTextContent('sound on');
  });
});

describe('Audio chip', () => {
  const chip = (t = tile(0, 'g1', { audible: true }), over = {}) =>
    render(
      <AudioChip
        tile={t}
        isAudioTile
        audioFollow
        masterMuted={false}
        noSignal={false}
        onClick={noop}
        {...over}
      />,
    );

  it('shows on air with AUTO while following, and master-muted', () => {
    const { container, unmount } = chip();
    expect(container.querySelector('.achip.on')).toHaveTextContent('AudioAuto');
    unmount();
    chip(undefined, { masterMuted: true });
    expect(screen.getByLabelText(/Audio on tile 1, all streams muted/)).toHaveClass('mm');
  });

  it('shows auto-muted with the reason on the audio tile in a break (R2)', () => {
    chip(breakTile(), {});
    expect(screen.getByLabelText(/auto-muted, commercial/)).toHaveClass('am');
  });

  it('offers Listen on a muted tile when the director is off, and a kept final reads as plain muted', () => {
    const { unmount } = chip(tile(1, 'g2'), { isAudioTile: false, audioFollow: false });
    expect(screen.getByRole('button', { name: 'Listen to tile 2' })).toHaveTextContent('MutedListen');
    unmount();
    chip(tile(1, 'g2', { kept: true, brk: { ...liveBrk, state: 'final', muted: true } }), {
      isAudioTile: false,
      audioFollow: false,
    });
    expect(screen.getByRole('button', { name: 'Listen to tile 2' })).not.toHaveClass('off');
  });
});

describe('Master volume on the players', () => {
  const stream = {
    label: 'HLS stream URL',
    typeLabel: 'HLS stream URL',
    detail: '',
    kind: { kind: 'stream_url' as const, url: 'https://stream.example.org/a.m3u8', headers: [] },
  };
  const props = {
    game: game('g1'),
    caption: null,
    dwell: null,
    captionDelayed: false,
    useMpvForTuners: false,
    onPin: noop,
    onFeature: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
  };

  it('resets scorebug detection from the tile menu', () => {
    const onResetScorebug = vi.fn();
    render(<Tile {...props} tile={tile(0, 'g1', { source: stream })} onResetScorebug={onResetScorebug} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Tile 1:/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset scorebug' }));
    expect(onResetScorebug).toHaveBeenCalledWith(0);
  });

  it('does not give a headline filler a player when volume applies to tiles', () => {
    const before = players.length;
    render(
      <HeadlineFiller
        rect={{ x: 0, y: 0, w: 300, h: 260 }}
        cards={[
          {
            id: 'n',
            source: 'ESPN',
            builtin: true,
            headline: 'Story',
            at: 0,
            image: null,
            sport: null,
            teams: [],
            gameId: null,
            yourTeam: false,
            onTile: null,
            alsoIn: 0,
          },
        ]}
        offset={0}
        total={1}
        now={0}
        reducedMotion
        onOpen={() => undefined}
      />,
    );
    expect(players.length).toBe(before);
  });

  it('applies one gain to every player and the master mute on top of R1', () => {
    players.length = 0;
    const heard = tile(0, 'g1', { audible: true, source: stream });
    const other = tile(1, 'g1', { source: stream });
    const { rerender } = render(
      <>
        <Tile {...props} tile={heard} masterVolume={40} masterMuted={false} />
        <Tile {...props} tile={other} masterVolume={40} masterMuted={false} />
      </>,
    );
    expect(players).toHaveLength(2);
    expect(players[0]!.volume.at(-1)).toBe(0.4);
    expect(players[1]!.volume.at(-1)).toBe(0.4);
    expect(players[0]!.muted.at(-1)).toBe(false);
    expect(players[1]!.muted.at(-1)).toBe(true);
    rerender(
      <>
        <Tile {...props} tile={heard} masterVolume={40} masterMuted />
        <Tile {...props} tile={other} masterVolume={40} masterMuted />
      </>,
    );
    expect(players[0]!.muted.at(-1)).toBe(true);
    expect(players[1]!.muted.at(-1)).toBe(true);
  });

  it('keeps an off-screen tile muted even when it holds the audio', () => {
    players.length = 0;
    render(<Tile {...props} tile={tile(0, 'g1', { audible: true, source: stream })} offscreen />);
    expect(players[0]!.muted.at(-1)).toBe(true);
  });
});

describe('Control bar', () => {
  const dockProps = (over: Partial<DockProps> = {}): DockProps => ({
    up: true,
    collapsed: false,
    onCollapse: vi.fn(),
    dockRef: { current: null },
    sync: { tile: 1, delayMs: 6000, auto: true },
    onNudge: vi.fn(),
    onSyncAuto: vi.fn(),
    volume: 80,
    muted: false,
    onVolume: vi.fn(),
    onMute: vi.fn(),
    audio: { tile: 'T1', autoMuted: false },
    layout: 'main3',
    layoutAuto: false,
    onLayout: vi.fn(),
    menu: null,
    onMenu: vi.fn(),
    directorOn: true,
    onDirector: vi.fn(),
    quality: 'auto',
    onQuality: vi.fn(),
    qualityTile: 1,
    cc: false,
    onCaptions: vi.fn(),
    popOut: false,
    onPopOut: vi.fn(),
    fullscreen: false,
    onFullscreen: vi.fn(),
    onShortcuts: vi.fn(),
    ...over,
  });

  it('every bound control names its key, and the shortcuts sheet lists the same keys (Dec7-E4)', () => {
    const p = dockProps();
    const { unmount } = render(
      <>
        <Dock {...p} />
        <DockStrip {...p} />
      </>,
    );
    const dock = screen.getByRole('region', { name: 'Player controls' });
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    const cases: [HTMLElement, string | RegExp, string][] = [
      [dock, /Collapse/, KEY.collapse],
      [dock, 'Score sync: half a second earlier', KEY.syncEarlier],
      [dock, 'Score sync: half a second later', KEY.syncLater],
      [dock, 'Mute all', KEY.mute],
      [dock, /^Layout:/, KEY.layout],
      [dock, /^Quality/, KEY.quality],
      [dock, 'Closed captions', KEY.captions],
      [dock, 'Pop out audio tile', KEY.popOut],
      [dock, 'Fullscreen', KEY.fullscreen],
      [strip, /Controls/, KEY.collapse],
      [strip, 'Mute all', KEY.mute],
      [strip, 'Shortcuts', KEY.shortcuts],
    ];
    for (const [where, name, key] of cases) {
      expect(within(where).getByRole('button', { name }), String(name)).toHaveAttribute(
        'aria-keyshortcuts',
        key,
      );
    }
    expect(within(dock).getByRole('switch', { name: 'Director auto-switch' })).toHaveAttribute(
      'aria-keyshortcuts',
      KEY.director,
    );
    unmount();
    render(<ShortcutsSheet onClose={vi.fn()} />);
    const sheet = screen.getByRole('dialog', { name: /Shortcuts/ });
    const listed = new Set(Array.from(sheet.querySelectorAll('kbd')).map((k) => k.textContent));
    for (const key of Object.values(KEY)) {
      expect(listed.has(keyLabel(key)), `the sheet lists ${key}`).toBe(true);
    }
    expect(within(sheet).getByRole('button', { name: 'Close' })).toHaveAttribute(
      'aria-keyshortcuts',
      'Escape',
    );
  });

  it('has no play/pause, no Go live and no LIVE indicator', () => {
    render(<Dock {...dockProps()} />);
    const bar = screen.getByRole('region', { name: 'Player controls' });
    expect(within(bar).queryByRole('button', { name: /play|pause|go live/i })).toBeNull();
    expect(bar).not.toHaveTextContent(/\bLIVE\b/);
  });

  it('steps the one master volume from the slider keys', () => {
    const p = dockProps();
    render(<Dock {...p} />);
    const slider = screen.getByRole('slider', { name: 'Volume, all streams' });
    expect(slider).toHaveAttribute('aria-valuenow', '80');
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    fireEvent.keyDown(slider, { key: 'PageDown' });
    fireEvent.keyDown(slider, { key: 'End' });
    expect(vi.mocked(p.onVolume).mock.calls.map((c) => c[0])).toEqual([85, 70, 100]);
  });

  it('groups the layout menu by tile count and picks a layout', () => {
    const p = dockProps({ menu: 'layout' });
    render(<Dock {...p} />);
    const group = screen.getByRole('radiogroup', { name: 'Layout' });
    const radios = within(group).getAllByRole('radio');
    // Auto + seven layouts in rows A · 1 · 4 · 6 · 8. No Side by side.
    expect(radios).toHaveLength(8);
    expect(
      [...group.querySelectorAll('.lrow')].map((r) => r.querySelectorAll('[role="radio"]').length),
    ).toEqual([1, 1, 2, 2, 2]);
    expect(within(group).queryByRole('radio', { name: /Side by side/ })).not.toBeInTheDocument();
    expect(within(group).getByRole('radio', { name: /^Auto/ })).toHaveAttribute('aria-checked', 'false');
    expect(within(group).getByRole('radio', { name: /1 \+ 3/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(group).getByRole('radio', { name: /Eight/ }));
    expect(p.onLayout).toHaveBeenCalledWith('grid8');
  });

  it('collapses from the handle; the strip expands again and shows the mute state', () => {
    const p = dockProps({ up: false, collapsed: true, muted: true });
    render(
      <>
        <Dock {...p} />
        <DockStrip {...p} />
      </>,
    );
    const strip = screen.getByRole('region', { name: 'Player controls, collapsed' });
    expect(strip).toHaveAttribute('data-up', 'true');
    expect(within(strip).getByRole('button', { name: 'Unmute all' })).toBeInTheDocument();
    fireEvent.click(within(strip).getByRole('button', { name: /Controls/ }));
    expect(p.onCollapse).toHaveBeenCalledWith(false);
  });
});

describe('useDockState', () => {
  beforeEach(() => localStorage.removeItem('endzone.dock'));
  afterEach(() => vi.useRealTimers());

  it('drops the expanded bar to the strip after 2.6 s idle, and activity brings it back', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDockState());
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(DOCK_IDLE_MS - 100));
    expect(result.current.up).toBe(true);
    act(() => vi.advanceTimersByTime(200));
    expect(result.current.up).toBe(false);
    expect(result.current.collapsed).toBe(false);
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.up).toBe(true);
  });

  it('never idles while a menu is open, or when auto-hide is off', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      (p: { menuOpen: boolean; autoHide: boolean }) => useDockState(p),
      {
        initialProps: { menuOpen: true, autoHide: true },
      },
    );
    act(() => vi.advanceTimersByTime(DOCK_IDLE_MS * 3));
    expect(result.current.up).toBe(true);
    rerender({ menuOpen: false, autoHide: false });
    act(() => vi.advanceTimersByTime(DOCK_IDLE_MS * 3));
    expect(result.current.up).toBe(true);
  });

  it('a press outside the bar hides it, and a press on the bar does not', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDockState());
    const bar = document.createElement('div');
    const onBar = document.createElement('button');
    bar.appendChild(onBar);
    const outside = document.createElement('button');
    document.body.append(bar, outside);
    result.current.dockRef.current = bar;
    act(() => outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(result.current.up).toBe(false);
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.up).toBe(false);
    act(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
    act(() => vi.advanceTimersByTime(0));
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.up).toBe(true);
    act(() => onBar.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(result.current.up).toBe(true);
    bar.remove();
    outside.remove();
  });

  it('a press that is cancelled or loses the window does not keep the bar down (Dec 9 audit E9)', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDockState());
    const bar = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(bar, outside);
    result.current.dockRef.current = bar;
    act(() => outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(result.current.up).toBe(false);
    act(() => window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })));
    act(() => vi.advanceTimersByTime(0));
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.up).toBe(true);
    act(() => outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(result.current.up).toBe(false);
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.up).toBe(false);
    act(() => void window.dispatchEvent(new Event('blur')));
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.up).toBe(true);
    bar.remove();
    outside.remove();
  });

  it('remembers the collapsed choice', () => {
    const { result, unmount } = renderHook(() => useDockState({ autoHide: false }));
    act(() => result.current.setCollapsed(true));
    expect(result.current.up).toBe(false);
    expect(localStorage.getItem('endzone.dock')).toBe('collapsed');
    unmount();
    const again = renderHook(() => useDockState({ autoHide: false }));
    expect(again.result.current.collapsed).toBe(true);
  });
});
