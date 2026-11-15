import { forwardRef, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Caption as CaptionT, DwellView, GameView, TileView } from '../types';
import { tileAriaLabel } from '../lib/format';
import { createPlayer, DemoFieldPlayer, webPlayable, type Player } from '../players';
import { Caption } from './Caption';
import { MuteIcon, PinIcon, SpeakerIcon } from './icons';

export interface TileActions {
  onPin: (tile: number) => void;
  onBack: (tile: number) => void;
  onNotBreak: (tile: number) => void;
  onOpenProvider: (tile: number, url: string) => void;
  onFocusTile: (tile: number) => void;
  /** Open the sources panel (recovery for a stream that won't play). */
  onOpenSources?: () => void;
}

interface Props extends TileActions {
  tile: TileView;
  game: GameView | undefined;
  caption: CaptionT | null;
  dwell: DwellView | null;
  captionDelayed: boolean;
  style?: CSSProperties;
  useMpvForTuners: boolean;
}

function sourceKey(t: TileView): string {
  return t.source ? JSON.stringify(t.source.kind) : 'none';
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(1000);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((es) => es.forEach((e) => setW(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

function Bug({ g }: { g: GameView }) {
  const team = (t: GameView['home'], s: number) => (
    <span className="tm">
      <i style={{ background: t.color }} />
      {t.rank ? <sup>{t.rank}</sup> : null}
      <span className="ab">{t.abbr}</span>
      <b className="sc">{s}</b>
    </span>
  );
  return (
    <div className="bug" aria-hidden="true">
      {team(g.away, g.awayScore)}
      {team(g.home, g.homeScore)}
      <span className="qc">{g.clockLabel}</span>
    </div>
  );
}

/** One multiview tile: player surface + overlays (bug, tags, likely chip, break overlay). */
export const Tile = forwardRef<HTMLDivElement, Props>(function Tile(p, outerRef) {
  const { tile: t, game: g } = p;
  const host = useRef<HTMLDivElement | null>(null);
  const player = useRef<Player | null>(null);
  const width = useSize(host);
  const compact = width < 300;
  const narrow = width < 240;
  const key = sourceKey(t);
  const [playError, setPlayError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Player lifecycle follows the source (and "Retry" after a playback error).
  useEffect(() => {
    const el = host.current;
    if (!el || !t.source) return;
    setPlayError(null);
    const pl = createPlayer(t.source.kind, t.index, { useMpvForTuners: p.useMpvForTuners });
    pl.onError?.((msg) => setPlayError(msg));
    pl.attach(el);
    player.current = pl;
    return () => {
      pl.destroy();
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t.index, p.useMpvForTuners, attempt]);

  useEffect(() => {
    const pl = player.current;
    if (!pl) return;
    pl.setMuted(!t.audible);
    pl.setQuality(t.featured ? 'featured' : 'small');
    if (pl instanceof DemoFieldPlayer) pl.update(g ?? null, t.brk.state === 'break');
  });

  const st = t.brk.state;
  const cls = [
    'tile',
    t.featured && 'featured',
    st === 'break' && 'is-break',
    st === 'likely_break' && 'is-likely',
    t.pinned && 'is-pinned',
    t.redZone && st === 'live' && 'redzone',
    t.audible && 'audible',
    compact && 'compact',
    narrow && 'narrow',
  ]
    .filter(Boolean)
    .join(' ');

  const kind = t.source?.kind;
  const tsStream = (kind?.kind === 'tuner' || kind?.kind === 'stream_url') && !webPlayable(kind.url);
  const setRefs = (el: HTMLDivElement | null) => {
    host.current = el;
    if (typeof outerRef === 'function') outerRef(el);
    else if (outerRef) outerRef.current = el;
  };

  return (
    <div
      ref={setRefs}
      className={cls}
      style={p.style}
      role="button"
      tabIndex={0}
      aria-pressed={t.pinned}
      aria-label={tileAriaLabel(t, g)}
      data-tile={t.index}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        p.onPin(t.index);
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
      {kind?.kind === 'video_embed' && (
        <iframe
          title={`Tile ${t.index + 1} video embed`}
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(kind.video_id)}?mute=1&controls=1`}
          allow="encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      )}
      {tsStream && (
        <div className="player-note">
          {p.useMpvForTuners ? (
            <div>
              <b>Playing in an mpv window</b>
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
      {g && <Bug g={g} />}
      {g && !compact && g.situationLabel && (
        <div className="sit" aria-hidden="true">
          {g.situationLabel}
        </div>
      )}
      <div className="tags">
        <span className="num" title={`Press ${t.index + 1} to focus`}>
          {t.index + 1}
        </span>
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
      {st === 'break' && (
        <div className="brk" role="status">
          <div className="brk-h">
            <MuteIcon />
            <span>{t.brk.halftime ? 'Halftime' : 'In break'}</span>
          </div>
          <div className="brk-cd">{t.brk.countdown}</div>
          <div className="brk-meta">Muted · {t.brk.evidence}</div>
          <div className="brk-conf" aria-hidden="true">
            <i style={{ width: `${Math.round(t.brk.confidence * 100)}%` }} />
          </div>
          <button tabIndex={-1} onClick={() => p.onBack(t.index)}>
            It’s back <kbd>B</kbd>
          </button>
        </div>
      )}
      {t.featured && p.caption && (
        <Caption
          key={`${t.index}:${p.caption.reason}:${p.caption.headline}`}
          caption={p.caption}
          dwell={p.dwell}
          delayed={p.captionDelayed}
        />
      )}
    </div>
  );
});

/** Collapse-mode bar for a tile in break (NOTES open question 2). */
export function BreakBar({
  tile,
  game,
  onBack,
}: {
  tile: TileView;
  game: GameView | undefined;
  onBack: (t: number) => void;
}) {
  return (
    <div
      className="tile bar"
      role="button"
      tabIndex={0}
      data-tile={tile.index}
      aria-label={tileAriaLabel(tile, game)}
      onKeyDown={(e) => {
        if (e.key === 'b' || e.key === 'B') onBack(tile.index);
      }}
    >
      <MuteIcon />
      <span>
        {game ? `${game.away.abbr}–${game.home.abbr}` : `Tile ${tile.index + 1}`} ·{' '}
        {tile.brk.halftime ? 'Halftime' : 'In break'}
      </span>
      <span className="bar-cd">{tile.brk.countdown}</span>
      <button className="x" tabIndex={-1} onClick={() => onBack(tile.index)}>
        It’s back <kbd>B</kbd>
      </button>
    </div>
  );
}
