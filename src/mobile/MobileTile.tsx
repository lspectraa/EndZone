import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { canEmbed } from '../lib/embed';
import { tileAriaLabel } from '../lib/format';
import { createPlayer, DemoFieldPlayer, type CapturedFrame, type Player } from '../players';
import { STREAM_ERRORS } from '../players/hlsPlayer';
import type { GameView, TileView } from '../types';
import { TeamLogo } from '../components/TeamLogo';
import { Icon } from './parts';
import { boutTag, cardSlot, sidesNow, winnerSide } from '../lib/fightCard';
import { countdownLabel, lastMinuteLine, remaining, spokenCountdown } from '../lib/finals';
import { breakKind, BREAK_KINDS } from '../lib/multiview';
import { pictureLabel, type PictureMode } from '../lib/picture';
import { swallowRelease } from './lib/swallowRelease';
import { breakClock, isCommercial, UNPLAYABLE_TEXT, unplayable } from './lib/view';

/** Where a tile is drawn. `hidden` keeps it playing (and heard) without taking space. */
export type TileRole = 'main' | 'bench' | 'grid' | 'pip' | 'hidden';

export interface TileHandlers {
  onTap: (tile: number) => void;
  onLongPress: (tile: number) => void;
  onItsBack: (tile: number) => void;
  onKeep: (tile: number) => void;
  onSwapLive: (tile: number) => void;
  onRemove: (tile: number) => void;
  /** "Not a break" on a likely break. */
  onNotBreak: (tile: number) => void;
  /** The audio chip with the director off: mute this tile, or listen to it. */
  onAudio: (tile: number) => void;
  /** Listen to another game (the break band's shortcut). */
  onListen: (tile: number) => void;
  /** The error card's Sources button. */
  onSources: () => void;
  /** How the picture fills the tile (the Picture sheet). */
  onPicture?: (tile: number) => void;
  /** A decoded frame for the commercial check and the scorebug reader. */
  onFrame: (tile: number, frame: CapturedFrame) => Promise<unknown>;
  /** The stream failed: try another source. Rejects when none is left. */
  onPlaybackFailed: (tile: number) => Promise<void>;
  /** The error card is up (true) or the stream is playing again (false). */
  onStreamError: (tile: number, failed: boolean) => void;
}

interface Props extends TileHandlers {
  tile: TileView;
  game: GameView | undefined;
  role: TileRole;
  /** Screen position (CSS order). */
  position: number;
  /** Holds the audio (engine `audioTile` / featured). */
  listening: boolean;
  now: number;
  masterVolume: number;
  masterMuted: boolean;
  /** Sample frames at this interval; null stops sampling (app hidden, PiP). */
  sampleMs: number | null;
  /** Cap the height (mobile data 720p cap, quality menu). */
  maxHeight: number | null;
  pinned: boolean;
  /** Just promoted by the director: amber outline and the "Director · in" stamp. */
  promoted: boolean;
  /** One game fills the screen: no program frame, corner flag, or audio chip. */
  bare: boolean;
  /**
   * The upright player: the score and the situation are on the card under the picture, so the picture
   * has only its LIVE mark, its number and the Picture button (ez-033).
   */
  plain?: boolean;
  /** The score and the clock on the picture (Settings). Off leaves the tile's number. */
  scorebug?: boolean;
  /** Audio follows the director, so the audio chip only shows where it is. */
  directorOn: boolean;
  /** How the picture is scaled (Picture menu); null for tiles without a picture. */
  crop: PictureMode | null;
  /** Closed captions on the stream that is heard. */
  captions: boolean;
  /** The best live game to listen to during this tile's break, or null. */
  listenTo: { tile: number; label: string } | null;
}

const LONG_PRESS_MS = 500;

const GIVE_UP_MS = 20_000;

function sourceKey(t: TileView): string {
  return t.source ? JSON.stringify(t.source.kind) : 'none';
}

/** One phone tile: the player surface, the score bug and the break/final/error states. */
export function MobileTile(p: Props) {
  const { tile: t, game: g, role } = p;
  const host = useRef<HTMLDivElement | null>(null);
  const player = useRef<Player | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const reported = useRef<string | null>(null);
  const cb = useRef(p);
  cb.current = p;
  const key = sourceKey(t);
  const blocked = unplayable(t);

  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((es) => {
      const r = es[0]?.contentRect;
      if (r) setSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Player lifecycle follows the source (and Retry).
  useEffect(() => {
    const el = host.current?.querySelector<HTMLElement>('.m-surface');
    if (!el || !t.source || blocked) return;
    setError(null);
    const pl = createPlayer(t.source.kind, t.index, { useMpvForTuners: false });
    const sourceId = t.source.id;
    let cancel = false;
    let giveUp = 0;
    let shown: string | null = null;
    const show = (msg: string) => {
      if (cancel || shown) return;
      shown = msg;
      setError(msg);
    };
    const fail = (msg: string) => {
      if (giveUp) window.clearTimeout(giveUp);
      giveUp = 0;
      if (!sourceId || reported.current === sourceId) {
        show(msg);
        return;
      }
      reported.current = sourceId;
      cb.current.onPlaybackFailed(t.index).catch(() => show(msg));
    };
    pl.onError?.((msg) => (pl.backend === 'hls' ? fail(msg) : !cancel && setError(msg)));
    pl.attach(el);
    player.current = pl;
    if (pl.backend === 'hls') {
      giveUp = window.setTimeout(() => {
        const v = el.querySelector('video');
        if (!v || v.readyState < 1) fail(STREAM_ERRORS.timeout);
      }, GIVE_UP_MS);
    }
    return () => {
      cancel = true;
      if (giveUp) window.clearTimeout(giveUp);
      pl.destroy();
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t.index, attempt, blocked]);

  useEffect(() => {
    cb.current.onStreamError(t.index, error != null);
    return () => cb.current.onStreamError(t.index, false);
  }, [error, t.index]);

  // Commercial check and scorebug: sample decoded frames while the app is in front.
  const kind = t.source?.kind.kind;
  const sample =
    p.sampleMs != null &&
    t.detection === 'data_and_scorebug' &&
    !t.linear &&
    (kind === 'stream_url' || kind === 'tuner');
  useEffect(() => {
    const pl = player.current;
    if (!sample || p.sampleMs == null || pl?.backend !== 'hls' || !pl.captureFrame) return;
    let busy = false;
    const id = window.setInterval(() => {
      if (busy) return;
      const frame = pl.captureFrame?.();
      if (!frame) return;
      busy = true;
      void cb.current.onFrame(t.index, frame).finally(() => {
        busy = false;
      });
    }, p.sampleMs);
    return () => window.clearInterval(id);
  }, [sample, p.sampleMs, key, t.index, attempt]);

  const st = t.brk.state;
  const commercial = isCommercial(t);
  useEffect(() => {
    const pl = player.current;
    if (!pl) return;
    // The engine decides who is heard (R1–R11); master mute and volume are a gain on top.
    pl.setMuted(!t.audible || p.masterMuted);
    pl.setVolume(p.masterVolume / 100);
    pl.setQuality(role === 'main' || role === 'pip' ? 'featured' : 'small');
    pl.setMaxHeight?.(p.maxHeight);
    pl.setCaptions?.(p.captions && t.audible);
    if (pl instanceof DemoFieldPlayer) pl.update(g ?? null, commercial);
  });

  // ---- gestures: tap, long-press (the slab menu) ----
  const press = useRef<{ timer: number; fired: boolean; x: number; y: number } | null>(null);
  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    const timer = window.setTimeout(() => {
      if (press.current) press.current.fired = true;
      swallowRelease();
      cb.current.onLongPress(t.index);
    }, LONG_PRESS_MS);
    press.current = { timer, fired: false, x: e.clientX, y: e.clientY };
  };
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
  };
  useEffect(() => () => void (press.current && window.clearTimeout(press.current.timer)), []);
  const move = (e: PointerEvent) => {
    const s = press.current;
    if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 12) {
      cancelPress();
      press.current = null;
    }
  };
  const up = (e: PointerEvent) => {
    const s = press.current;
    press.current = null;
    if (!s) return;
    window.clearTimeout(s.timer);
    if (s.fired || (e.target as HTMLElement).closest('button, a')) return;
    cb.current.onTap(t.index);
  };

  const heard = t.audible && !p.masterMuted && !error;
  const small = role === 'bench' || role === 'grid';
  const cls = [
    'm-tile',
    `r-${role}`,
    p.bare && 'bare',
    t.featured && 'pgm',
    p.listening && 'listen',
    heard && 'heard',
    commercial && 'is-break',
    st === 'final' && 'is-final',
    p.promoted && 'promoted',
    error && 'is-error',
  ]
    .filter(Boolean)
    .join(' ');
  const style = {
    order: p.position,
    ...(size ? { '--tile-w': `${size.w}px`, '--tile-h': `${size.h}px` } : {}),
  } as CSSProperties;
  const bk = breakKind(t);

  return (
    <div
      ref={host}
      className={cls}
      style={style}
      data-tile={t.index}
      data-pos={p.position}
      data-crop={p.crop ?? undefined}
      role={role === 'hidden' ? undefined : 'button'}
      tabIndex={role === 'hidden' || role === 'pip' ? -1 : 0}
      aria-hidden={role === 'hidden' ? true : undefined}
      inert={role === 'hidden' ? true : undefined}
      aria-label={role === 'hidden' ? undefined : tileAriaLabel(t, g)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        cancelPress();
        press.current = null;
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          p.onTap(t.index);
        } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          p.onLongPress(t.index);
        }
      }}
    >
      <div className="m-surface" />
      {t.source?.kind.kind === 'video_embed' && size && canEmbed(size.w, size.h) && (
        <iframe
          className="m-embed"
          title={`Tile ${t.index + 1} video embed`}
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(t.source.kind.video_id)}?mute=1&controls=1`}
          allow="encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      )}
      {t.source?.kind.kind === 'video_embed' && size && !canEmbed(size.w, size.h) && (
        <div className="m-note">
          <a
            href={`https://www.youtube.com/watch?v=${encodeURIComponent(t.source.kind.video_id)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Too small to embed · Open on YouTube
          </a>
        </div>
      )}
      {blocked && blocked !== 'no_source' && (
        <div className="m-note">
          <b>{UNPLAYABLE_TEXT[blocked]}</b>
        </div>
      )}
      {p.plain && role === 'main' && (
        <span className="m-tchip" aria-hidden="true">
          {st === 'live' && g?.status === 'in_progress' && <b>Live</b>}
          <span>T{t.index + 1}</span>
        </span>
      )}
      {/* A break, a final and an error have their own buttons down there. */}
      {p.plain && role === 'main' && p.crop && !bk && st !== 'final' && !error && (
        <button
          type="button"
          className="m-fitb"
          aria-haspopup="dialog"
          aria-label={`Picture: ${pictureLabel(p.crop)}`}
          onClick={() => p.onPicture?.(t.index)}
        >
          <Icon name="full" />
        </button>
      )}
      {role !== 'pip' && !p.plain && g && <Bug t={t} g={g} small={small} score={p.scorebug !== false} />}
      {role !== 'pip' && !p.plain && !g && t.source && (
        <div className="m-bug">
          <span className="num">{t.index + 1}</span>
          <span className="lbl">{t.source.label}</span>
        </div>
      )}
      {role !== 'pip' && !p.bare && (
        <AudioChip
          t={t}
          listening={p.listening}
          masterMuted={p.masterMuted}
          small={small}
          directorOn={p.directorOn}
          onAudio={p.onAudio}
        />
      )}
      {p.pinned && role !== 'pip' && (
        <span className="m-pinb" title="Pinned">
          <Icon name="pin" />
          <span className="sr-only">Pinned</span>
        </span>
      )}
      {p.promoted && role !== 'pip' && (
        <span className="m-stamp" aria-hidden="true">
          Director · in
        </span>
      )}
      {role !== 'pip' && bk && (
        <div className={`m-l3${small ? ' sm' : ''}`} data-kind={bk}>
          <span className="m-l3-t">{small ? BREAK_KINDS[bk].short : BREAK_KINDS[bk].long}</span>
          <span className="m-l3-c">{breakClock(t, p.now)}</span>
          <button type="button" className="m-l3-b" onClick={() => p.onItsBack(t.index)}>
            It’s back<span className="sr-only">, tile {t.index + 1}</span>
          </button>
        </div>
      )}
      {role !== 'pip' && st === 'likely_break' && (
        <LikelyBreak t={t} small={small} onNotBreak={() => p.onNotBreak(t.index)} />
      )}
      {role === 'main' && st === 'final' && g && (
        <FinalCard t={t} g={g} now={p.now} onKeep={p.onKeep} onSwap={p.onSwapLive} onRemove={p.onRemove} />
      )}
      {small && st === 'final' && (
        <span className="m-finplate">
          {t.kept
            ? 'Final · kept'
            : t.closesAt != null
              ? `Final · ${countdownLabel(remaining(p.now, t.closesAt))}`
              : 'Final'}
          {(t.kept || t.closesAt != null) && (
            <button type="button" onClick={() => p.onRemove(t.index)}>
              {t.kept ? 'Close' : 'Close now'}
              <span className="sr-only">, tile {t.index + 1}</span>
            </button>
          )}
        </span>
      )}
      {error && (
        <div className="m-note err" role="status">
          <b>Stream won’t play</b>
          <span>{error}</span>
          <span className="m-note-a">
            <button type="button" className="m-btn sm" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
            <button type="button" className="m-btn sm ghost" onClick={p.onSources}>
              <Icon name="plug" />
              Sources
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Score bug: number (+ PGM), team slabs with marks and scores, clock; situation under it on big tiles.
 * Without `score` it is the number alone, so a stream's own score box at the bottom stays clear.
 */
function Bug({ t, g, small, score }: { t: TileView; g: GameView; small: boolean; score: boolean }) {
  const hide = !!g.scorePending || g.status === 'scheduled';
  const st = t.brk.state;
  const clock = st === 'final' ? 'FINAL' : t.screenClock || g.clockLabel;
  const { away, home } = sidesNow(g);
  const won = winnerSide(g);
  const team = (side: 'away' | 'home', tm: GameView['home'], s: number, o: number) => (
    <span
      className={`tm${(!hide && s < o) || (won != null && won !== side) ? ' trail' : ''}`}
      style={{ ['--c' as string]: tm.color } as CSSProperties}
    >
      <TeamLogo team={tm} size={small ? 16 : 22} />
      <b>{tm.abbr}</b>
      {won === side ? <i className="won">W</i> : null}
      {g.fightCard ? null : <s>{hide ? '–' : s}</s>}
    </span>
  );
  // An MMA card's situation is the two names already here, so this says what kind of bout it is.
  const about = g.fightCard ? boutTag(g) : g.situationLabel;
  const sit = !small && st === 'live' && !g.scorePending ? about : '';
  const num = (
    <span className="num">
      {t.featured && !small ? <em>PGM</em> : null}
      {t.index + 1}
    </span>
  );
  if (!score)
    return (
      <div className="m-bug" aria-hidden="true">
        {num}
      </div>
    );
  return (
    <div className="m-bug" aria-hidden="true" data-card={g.fightCard ? '' : undefined}>
      {num}
      {team('away', away, g.awayScore, g.homeScore)}
      {team('home', home, g.homeScore, g.awayScore)}
      {!small && <span className="clk">{clock}</span>}
      {sit && <span className={`dd${t.redZone ? ' rz' : ''}`}>{t.redZone ? `▲ ${sit}` : sit}</span>}
    </div>
  );
}

/**
 * The listening tile's audio state. With the director on it only shows where the audio is (as on
 * the desktop); with it off, pressing it mutes this tile or, when nothing is heard, listens to it.
 */
function AudioChip({
  t,
  listening,
  masterMuted,
  small,
  directorOn,
  onAudio,
}: {
  t: TileView;
  listening: boolean;
  masterMuted: boolean;
  small: boolean;
  directorOn: boolean;
  onAudio: (tile: number) => void;
}) {
  if (!listening) return null;
  const autoMuted = t.brk.muted && !(t.brk.state === 'final' && t.kept);
  // `clear_audio` (Mute) leaves nothing heard while this tile stays the listening one.
  const cleared = !t.audible && !autoMuted;
  const muted = autoMuted || masterMuted || cleared;
  const text = masterMuted ? 'Muted' : autoMuted ? 'Auto-muted' : cleared ? 'Muted' : 'Audio';
  const chip = (
    <span className={`m-aud${muted ? ' off' : ''}`}>
      <Icon name={muted ? 'muted' : 'speaker'} />
      {small ? <span className="sr-only">{text}</span> : <span>{text}</span>}
    </span>
  );
  if (directorOn) return chip;
  return (
    <button
      type="button"
      className="m-audb"
      aria-pressed={t.audible}
      aria-label={
        t.audible
          ? `Audio on tile ${t.index + 1}${masterMuted ? ', all streams muted' : ''}. Press to mute this tile`
          : `Listen to tile ${t.index + 1}`
      }
      onClick={() => onAudio(t.index)}
    >
      {chip}
    </button>
  );
}

/** Likely break: low confidence never mutes (R4). "Not a break" tells the detector it is play. */
function LikelyBreak({ t, small, onNotBreak }: { t: TileView; small: boolean; onNotBreak: () => void }) {
  const why = t.brk.chip.replace(/^Likely break\s*·\s*/i, '');
  if (small) {
    return (
      <button
        type="button"
        className="m-likely sm"
        aria-label={`Likely break on tile ${t.index + 1}. Not a break`}
        onClick={onNotBreak}
      >
        <i aria-hidden="true" />
        Not a break
      </button>
    );
  }
  return (
    <div className="m-likely" role="status">
      <i aria-hidden="true" />
      <span>
        Likely break
        <small>{why ? `${why} · ` : ''}sound stays on</small>
      </span>
      <button type="button" className="m-l3-b" onClick={onNotBreak}>
        Not a break<span className="sr-only">, tile {t.index + 1}</span>
      </button>
    </div>
  );
}

/** Final card on the big tile (inside the tile, so it never covers the toast lane or the dock). */
function FinalCard({
  t,
  g,
  now,
  onKeep,
  onSwap,
  onRemove,
}: {
  t: TileView;
  g: GameView;
  now: number;
  onKeep: (tile: number) => void;
  onSwap: (tile: number) => void;
  onRemove: (tile: number) => void;
}) {
  const win = g.homeScore === g.awayScore ? null : g.homeScore > g.awayScore ? g.home : g.away;
  const by = Math.abs(g.homeScore - g.awayScore);
  const line = g.fightCard ? cardSlot(g)?.lead : win ? `${win.abbr} by ${by}` : 'Tied';
  const left = t.closesAt != null && !t.kept ? remaining(now, t.closesAt) : null;
  const clock = left != null ? countdownLabel(left) : null;
  return (
    <div className="m-final" role="group" aria-label={`Final, tile ${t.index + 1}`}>
      <div className="m-final-h">
        <b>Final</b>
        <span>{line}</span>
        {clock && left != null && (
          <span role="timer" aria-live="off" aria-label={`Closes in ${spokenCountdown(left)}`}>
            <span aria-hidden="true">{clock}</span>
          </span>
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {lastMinuteLine(t.index, left)}
      </span>
      <p>
        {t.kept
          ? 'You kept this stream on.'
          : 'The stream is still playing. Keep watching brings the sound back.'}
      </p>
      <div className="m-final-a">
        {!t.kept && (
          <button type="button" className="m-btn pri sm" onClick={() => onKeep(t.index)}>
            Keep watching
          </button>
        )}
        <button type="button" className="m-btn sm" onClick={() => onSwap(t.index)}>
          Swap in live
        </button>
        <button type="button" className="m-btn sm ghost" onClick={() => onRemove(t.index)}>
          {clock ? 'Close now' : 'Remove'}
        </button>
      </div>
    </div>
  );
}
