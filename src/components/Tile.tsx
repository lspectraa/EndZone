import { forwardRef, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { BaseballView, Caption as CaptionT, DwellView, GameView, TileView } from '../types';
import { canEmbed } from '../lib/embed';
import { gameOff, inningMark, mmss, tileAriaLabel } from '../lib/format';
import {
  PICTURE_MODES,
  loadPicture,
  pictureHint,
  pictureKey,
  pictureLabel,
  savePicture,
  type PictureMode,
} from '../lib/picture';
import { createPlayer, DemoFieldPlayer, webPlayable, type CapturedFrame, type Player } from '../players';
import { Caption } from './Caption';
import { MuteIcon, PinIcon, SpeakerIcon } from './icons';
import { safeLogoSrc } from '../lib/teamLogo';

export interface TileActions {
  onPin: (tile: number) => void;
  /** Click: feature this tile without pinning it. */
  onFeature: (tile: number) => void;
  onBack: (tile: number) => void;
  onNotBreak: (tile: number) => void;
  onOpenProvider: (tile: number, url: string) => void;
  onFocusTile: (tile: number) => void;
  /** Open the sources panel (recovery for a stream that won't play). */
  onOpenSources?: () => void;
  /** A decoded frame, about once a second, including while the game is on. Provider windows never call this. */
  onFrame?: (tile: number, frame: CapturedFrame) => void;
  /** Mute this tile, or give it the audio if it is muted. */
  onToggleMute: (tile: number) => void;
  /** Take the stream off this tile. */
  onRemove: (tile: number) => void;
  /** Cancel the ten-minute close after a final. */
  onKeep: (tile: number) => void;
  /** The stream failed to load. Try another saved mirror of this game. */
  onPlaybackFailed?: (tile: number) => void;
}

interface Props extends TileActions {
  tile: TileView;
  game: GameView | undefined;
  caption: CaptionT | null;
  dwell: DwellView | null;
  captionDelayed: boolean;
  style?: CSSProperties;
  useMpvForTuners: boolean;
  spoilerFree?: boolean;
}

function awayTitle(t: TileView, g: GameView | undefined): string | null {
  switch (t.brk.state) {
    case 'halftime':
      return 'Halftime';
    case 'intermission':
      return 'Intermission';
    case 'delay':
      return 'Weather delay';
    case 'final':
      return g?.status === 'postponed' ? 'Postponed' : 'Final';
    case 'break':
      return t.brk.halftime ? 'Halftime' : 'Commercial';
    case 'live':
    case 'likely_break':
      return null;
    default: {
      const never: never = t.brk.state;
      return never;
    }
  }
}

function sourceKey(t: TileView): string {
  return t.source ? JSON.stringify(t.source.kind) : 'none';
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [box, setBox] = useState({ width: 0, height: 0, known: false });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((es) =>
      es.forEach((e) => setBox({ width: e.contentRect.width, height: e.contentRect.height, known: true })),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

/** Three bases as rotated squares: 2nd at the top, 1st right, 3rd left. Filled when occupied. */
function Diamond({ b }: { b: BaseballView }) {
  const base = (cx: number, cy: number, on: boolean, name: string) => (
    <rect
      data-base={name}
      className={on ? 'on' : undefined}
      x={cx - 3.2}
      y={cy - 3.2}
      width={6.4}
      height={6.4}
      transform={`rotate(45 ${cx} ${cy})`}
    />
  );
  return (
    <svg className="dia" viewBox="0 0 24 18" aria-hidden="true" focusable="false">
      {base(12, 5.5, b.onSecond, 'second')}
      {base(18.5, 12, b.onFirst, 'first')}
      {base(5.5, 12, b.onThird, 'third')}
    </svg>
  );
}

/** Baseball part of the bug: inning, outs (filled dot = out), count and the bases. */
function BaseballBug({ g, b, compact }: { g: GameView; b: BaseballView; compact: boolean }) {
  const batting = b.half === 'top' || b.half === 'bottom';
  return (
    <>
      <span className="qc inn">{inningMark(g, b)}</span>
      {batting && (
        <span className="bb">
          <span className="outs" data-outs={b.outs}>
            {[0, 1, 2].map((i) => (
              <i key={i} className={i < b.outs ? 'on' : undefined} />
            ))}
          </span>
          {!compact && (
            <span className="cnt">
              {b.balls}-{b.strikes}
            </span>
          )}
          {!compact && <Diamond b={b} />}
        </span>
      )}
    </>
  );
}

function Bug({ g, clock, compact = false }: { g: GameView; clock?: string | null; compact?: boolean }) {
  const team = (t: GameView['home'], s: number) => (
    <span className="tm">
      {safeLogoSrc(t.logo) ? (
        <img src={safeLogoSrc(t.logo) ?? undefined} alt="" />
      ) : (
        <i style={{ background: t.color }} />
      )}
      {t.rank ? <sup>{t.rank}</sup> : null}
      <span className="ab">{t.abbr}</span>
      <b className="sc">{s}</b>
    </span>
  );
  const b = g.baseball;
  const dh = b?.doubleheaderGame;
  return (
    <div className="bug" aria-hidden="true">
      {team(g.away, g.awayScore)}
      {team(g.home, g.homeScore)}
      {b && g.status === 'in_progress' ? (
        <BaseballBug g={g} b={b} compact={compact} />
      ) : (
        <span className="qc">{clock || g.clockLabel}</span>
      )}
      {dh ? <span className="dh">G{dh}</span> : null}
    </div>
  );
}

/** One multiview tile: player surface + overlays (bug, tags, likely chip, break overlay). */
export const Tile = forwardRef<HTMLDivElement, Props>(function Tile(p, outerRef) {
  const { tile: t, game: g } = p;
  const host = useRef<HTMLDivElement | null>(null);
  const player = useRef<Player | null>(null);
  const box = useSize(host);
  const compact = box.known && box.width < 300;
  const narrow = box.known && box.width < 240;
  const key = sourceKey(t);
  const [playError, setPlayError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reported = useRef<string | null>(null);
  const onFrame = useRef(p.onFrame);
  onFrame.current = p.onFrame;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const cropId = pictureKey(t.source?.id, t.index);
  const [crop, setCrop] = useState<PictureMode>(() => loadPicture(cropId));
  const [cropOpen, setCropOpen] = useState(false);
  const cropBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setCrop(loadPicture(cropId));
  }, [cropId]);

  // Player lifecycle follows the source (and "Retry" after a playback error).
  useEffect(() => {
    const el = host.current;
    if (!el || !t.source) return;
    setPlayError(null);
    const pl = createPlayer(t.source.kind, t.index, { useMpvForTuners: p.useMpvForTuners });
    const sourceId = t.source.id;
    const kind = t.source.kind.kind;
    const report = () => {
      if (!sourceId || reported.current === sourceId) return;
      reported.current = sourceId;
      p.onPlaybackFailed?.(t.index);
    };
    pl.onError?.((msg) => {
      setPlayError(msg);
      if (pl.backend === 'hls') report();
    });
    pl.attach(el);
    player.current = pl;
    let giveUp = 0;
    if (pl.backend === 'hls' && (kind === 'stream_url' || kind === 'tuner')) {
      // A stream that never delivers a frame is the same as a fatal error.
      giveUp = window.setTimeout(() => {
        const video = el.querySelector('video');
        if (video && video.readyState >= 1) return;
        report();
      }, 20_000);
    }
    return () => {
      if (giveUp) window.clearTimeout(giveUp);
      pl.destroy();
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t.index, p.useMpvForTuners, attempt]);

  const st = t.brk.state;
  // Sample the whole time a decoded stream is up. A commercial has to be visible before any
  // data feed has called a stoppage, and with no feed at all.
  const kindName = t.source?.kind.kind;
  const sample = t.detection === 'data_and_scorebug' && (kindName === 'stream_url' || kindName === 'tuner');
  useEffect(() => {
    const pl = player.current;
    if (!sample || pl?.backend !== 'hls' || !pl.captureFrame) return;
    const timer = window.setInterval(() => {
      const frame = pl.captureFrame?.();
      if (frame) onFrame.current?.(t.index, frame);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sample, key, t.index, attempt]);

  useEffect(() => {
    const pl = player.current;
    if (!pl) return;
    pl.setMuted(!t.audible);
    pl.setQuality(t.featured ? 'featured' : 'small');
    if (pl instanceof DemoFieldPlayer) pl.update(g ?? null, gameOff(t.brk.state));
  });

  const away = awayTitle(t, g);
  const cls = [
    'tile',
    t.featured && 'featured',
    st === 'break' && 'is-break',
    st === 'halftime' && 'is-half',
    st === 'intermission' && 'is-intermission',
    st === 'delay' && 'is-delay',
    st === 'final' && 'is-final',
    st === 'likely_break' && 'is-likely',
    t.pinned && 'is-pinned',
    t.redZone && st === 'live' && 'redzone',
    t.scoringPosition && st === 'live' && 'risp',
    t.audible && 'audible',
    compact && 'compact',
    narrow && 'narrow',
  ]
    .filter(Boolean)
    .join(' ');

  const kind = t.source?.kind;
  const tsStream = (kind?.kind === 'tuner' || kind?.kind === 'stream_url') && !webPlayable(kind.url);
  const hasPicture =
    kind?.kind === 'demo' ||
    kind?.kind === 'video_embed' ||
    ((kind?.kind === 'stream_url' || kind?.kind === 'tuner') && !tsStream);
  const setRefs = (el: HTMLDivElement | null) => {
    host.current = el;
    if (typeof outerRef === 'function') outerRef(el);
    else if (outerRef) outerRef.current = el;
  };

  return (
    <div
      ref={setRefs}
      className={cls}
      data-crop={crop}
      style={
        box.known
          ? ({
              ...p.style,
              '--tile-w': `${box.width}px`,
              '--tile-h': `${box.height}px`,
            } as CSSProperties)
          : p.style
      }
      role="button"
      tabIndex={0}
      aria-pressed={t.pinned}
      aria-label={tileAriaLabel(t, g, p.spoilerFree)}
      data-tile={t.index}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, [role="menu"]')) return;
        p.onFeature(t.index);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onFocus={() => p.onFocusTile(t.index)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          p.onPin(t.index);
        }
      }}
    >
      <div className="shade" />
      {kind?.kind === 'provider_window' && (
        <div className="player-note">
          <div>
            <b>Provider window</b>
            Plays in the provider’s own window (remote-control mode). Data-only break detection.
            <br />
            <button className="btn" onClick={() => p.onOpenProvider(t.index, kind.external_url)}>
              Open window
            </button>
          </div>
        </div>
      )}
      {kind?.kind === 'video_embed' && box.known && canEmbed(box.width, box.height) && (
        <iframe
          title={`Tile ${t.index + 1} video embed`}
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(kind.video_id)}?mute=1&controls=1`}
          allow="encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      )}
      {kind?.kind === 'video_embed' && box.known && !canEmbed(box.width, box.height) && (
        <div className="player-note">
          <a
            href={`https://www.youtube.com/watch?v=${encodeURIComponent(kind.video_id)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Too small to embed · Open on YouTube
          </a>
        </div>
      )}
      {tsStream && (
        <div className="player-note">
          {p.useMpvForTuners ? (
            <div>
              <b>mpv support not available yet</b>
              MPEG-TS stream · the director mutes and unmutes that window.
            </div>
          ) : (
            <div>
              <b>Needs mpv</b>
              This MPEG-TS stream can’t play in the built-in player. Enable mpv in Settings.
            </div>
          )}
        </div>
      )}
      {playError && (
        <div className="player-note play-error" role="status">
          <div>
            <b>Stream won’t play</b>
            {playError}
            <br />
            <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
            {p.onOpenSources && (
              <button className="btn" onClick={() => p.onOpenSources?.()}>
                Sources
              </button>
            )}
          </div>
        </div>
      )}
      {!t.source && (
        <div className="player-note">
          <div>
            <b>No source</b>
            Press S to add one.
          </div>
        </div>
      )}
      {g && <Bug g={g} clock={t.screenClock} compact={compact} />}
      {g && !compact && g.situationLabel && (
        <div className="sit" aria-hidden="true">
          {g.situationLabel}
        </div>
      )}
      <div className="tags">
        <span className="num" title={`Press ${t.index + 1} to focus`}>
          {t.index + 1}
        </span>
        {hasPicture && (
          <button
            ref={cropBtn}
            type="button"
            className="crop"
            aria-haspopup="menu"
            aria-expanded={cropOpen}
            aria-label={`Picture: ${pictureLabel(crop)}`}
            title={pictureHint(crop)}
            onClick={() => {
              setMenu(null);
              setCropOpen((open) => !open);
            }}
          >
            {pictureLabel(crop)}
          </button>
        )}
        <span className="aud">
          {t.audible ? (
            <>
              <SpeakerIcon />
              <span>Audio</span>
            </>
          ) : (
            <MuteIcon />
          )}
        </span>
        {t.pinned && (
          <span className="pinned">
            <PinIcon />
            <span>Pinned</span>
          </span>
        )}
      </div>
      {t.brk.backFlash && st === 'live' && (
        <div className="flash" aria-hidden="true">
          <span>{t.brk.backFlash}</span>
        </div>
      )}
      {st === 'likely_break' && (
        <div className="likely" role="status">
          <span className="lk-dot" aria-hidden="true" />
          <span className="lk-t">{t.brk.chip}</span>
          <button tabIndex={-1} onClick={() => p.onNotBreak(t.index)}>
            Not a break <kbd>N</kbd>
          </button>
        </div>
      )}
      {away && (
        <div className="brk" role="status">
          <div className="brk-h">
            <MuteIcon />
            <span>{away}</span>
          </div>
          <div className="brk-cd">
            {st === 'final' && t.closesInMs != null
              ? `Closing in ${mmss(t.closesInMs / 1000)}`
              : t.brk.countdown}
          </div>
          <div className="brk-meta">Muted · {t.brk.evidence}</div>
          <div className="brk-conf" aria-hidden="true">
            <i style={{ width: `${Math.round(t.brk.confidence * 100)}%` }} />
          </div>
          {st === 'final' ? (
            <button tabIndex={-1} onClick={() => p.onRemove(t.index)}>
              Close now
            </button>
          ) : (
            <button tabIndex={-1} onClick={() => p.onBack(t.index)}>
              It’s back <kbd>B</kbd>
            </button>
          )}
          {st === 'final' && t.closesInMs != null && (
            <button tabIndex={-1} onClick={() => p.onKeep(t.index)}>
              Keep stream
            </button>
          )}
        </div>
      )}
      {cropOpen && cropBtn.current && (
        <CropMenu
          anchor={cropBtn.current}
          mode={crop}
          onClose={() => setCropOpen(false)}
          onPick={(mode) => {
            setCrop(mode);
            savePicture(cropId, mode);
            setCropOpen(false);
          }}
        />
      )}
      {menu && (
        <TileMenu
          tile={t}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onPin={() => p.onPin(t.index)}
          onToggleMute={() => p.onToggleMute(t.index)}
          onRemove={() => p.onRemove(t.index)}
          onKeep={() => p.onKeep(t.index)}
          onBack={() => p.onBack(t.index)}
          onNotBreak={() => p.onNotBreak(t.index)}
          onOpenSources={p.onOpenSources}
        />
      )}
      {t.featured && p.caption && (
        <Caption
          key={`${t.index}:${p.caption.reason}`}
          caption={p.caption}
          dwell={p.dwell}
          delayed={p.captionDelayed}
          spoilerFree={p.spoilerFree ?? false}
        />
      )}
    </div>
  );
});

function CropMenu({
  anchor,
  mode,
  onClose,
  onPick,
}: {
  anchor: HTMLElement;
  mode: PictureMode;
  onClose: () => void;
  onPick: (mode: PictureMode) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [anchor, onClose]);
  const rect = anchor.getBoundingClientRect();
  const width = 196;
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 220));
  return createPortal(
    <div
      ref={ref}
      className="tile-menu crop-menu"
      role="menu"
      aria-label="Picture"
      style={{ left, top, width }}
    >
      {PICTURE_MODES.map((item) => (
        <button
          key={item}
          type="button"
          role="menuitemradio"
          aria-checked={item === mode}
          onClick={() => onPick(item)}
        >
          <b>{pictureLabel(item)}</b>
          <span>{pictureHint(item)}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

function TileMenu({
  tile: t,
  x,
  y,
  onClose,
  onPin,
  onToggleMute,
  onRemove,
  onKeep,
  onBack,
  onNotBreak,
  onOpenSources,
}: {
  tile: TileView;
  x: number;
  y: number;
  onClose: () => void;
  onPin: () => void;
  onToggleMute: () => void;
  onRemove: () => void;
  onKeep: () => void;
  onBack: () => void;
  onNotBreak: () => void;
  onOpenSources?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [onClose]);
  const act = (fn: () => void) => {
    fn();
    onClose();
  };
  const left = Math.max(8, Math.min(x, window.innerWidth - 220));
  const top = Math.max(8, Math.min(y, window.innerHeight - 280));
  return createPortal(
    <div ref={ref} className="tile-menu" role="menu" aria-label={`Tile ${t.index + 1}`} style={{ left, top }}>
      <button role="menuitem" onClick={() => act(onPin)}>
        {t.pinned ? 'Unpin' : 'Pin'}
      </button>
      <button role="menuitem" onClick={() => act(onToggleMute)}>
        {t.audible ? 'Mute' : 'Unmute'}
      </button>
      {t.brk.state === 'likely_break' && (
        <button role="menuitem" onClick={() => act(onNotBreak)}>
          Not a break
        </button>
      )}
      {gameOff(t.brk.state) && (
        <button role="menuitem" onClick={() => act(onBack)}>
          It’s back
        </button>
      )}
      {t.brk.state === 'final' && t.closesInMs != null && (
        <button role="menuitem" onClick={() => act(onKeep)}>
          Keep stream
        </button>
      )}
      {t.source && (
        <button role="menuitem" onClick={() => act(onRemove)}>
          Remove stream
        </button>
      )}
      {onOpenSources && (
        <button role="menuitem" onClick={() => act(onOpenSources)}>
          Sources
        </button>
      )}
    </div>,
    document.body,
  );
}

/** Collapse-mode bar for a tile in break (NOTES open question 2). */
export function BreakBar({
  tile,
  game,
  onBack,
  spoilerFree = false,
}: {
  tile: TileView;
  game: GameView | undefined;
  onBack: (t: number) => void;
  spoilerFree?: boolean;
}) {
  return (
    <div
      className="tile bar"
      role="button"
      tabIndex={0}
      data-tile={tile.index}
      aria-label={tileAriaLabel(tile, game, spoilerFree)}
      onKeyDown={(e) => {
        if (e.key === 'b' || e.key === 'B') onBack(tile.index);
      }}
    >
      <MuteIcon />
      <span>
        {game ? `${game.away.abbr}–${game.home.abbr}` : `Tile ${tile.index + 1}`} ·{' '}
        {awayTitle(tile, game) ?? 'Commercial'}
      </span>
      <span className="bar-cd">{tile.brk.countdown}</span>
      <button className="x" tabIndex={-1} onClick={() => onBack(tile.index)}>
        It’s back <kbd>B</kbd>
      </button>
    </div>
  );
}
