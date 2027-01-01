import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { canEmbed } from '../lib/embed';
import { tileAriaLabel } from '../lib/format';
import { useFreezeRecovery } from '../lib/freezeRecovery';
import { isTileChanged, resetFallbackTried, STREAM_FALLBACK_CAP } from '../lib/streamFallback';
import { useAskedFor } from '../lib/streamSearch';
import { DIAG_TEXT, eventSourceName, playbackFromFlags } from '../lib/diagnostics';
import { clearTilePlayback, recordDiagEvent, reportTilePlayback } from '../lib/diagnosticsStore';
import { createPlayer, DemoFieldPlayer, type CapturedFrame, type Player } from '../players';
import { STREAM_ERRORS } from '../players/hlsPlayer';
import { emptyFreezeWatch, FREEZE_POLL_MS, freezeTick } from '../players/freeze';
import type { GameView, TileView } from '../types';
import { FindingPill } from '../components/FindingPill';
import { BarSlot, ScoreBar, type BarPart, type BarTeam } from '../components/ScoreBar';
import { TeamLogo } from '../components/TeamLogo';
import { Icon } from './parts';
import { FinalCard, KeptFinalTag } from '../components/TileOverlays';
import { boutTag, sidesNow, winnerSide } from '../lib/fightCard';
import { BAR_BAND, pictureInset, pictureShape, placeBar, type BarPlace } from '../lib/scorebar';
import { useKeptCard } from '../lib/useKeptCard';
import { usePictureSize } from '../lib/usePictureSize';
import { useStable } from '../lib/useStable';
import { breakKind, BREAK_KINDS, tileSize } from '../lib/multiview';
import type { PictureMode } from '../lib/picture';
import type { Rise } from './lib/rotary';
import { swallowRelease } from './lib/swallowRelease';
import type { WallSpot } from './lib/useWallSpots';
import { breakClock, isCommercial, isFootball, UNPLAYABLE_TEXT, unplayable } from './lib/view';

/** Where a tile is drawn. `hidden` keeps it playing (and heard) without taking space. */
export type TileRole = 'main' | 'bench' | 'grid' | 'pip' | 'hidden';

export interface TileHandlers {
  onTap: (tile: number) => void;
  onLongPress: (tile: number) => void;
  onItsBack: (tile: number) => void;
  onKeep: (tile: number) => void;
  onRemove: (tile: number) => void;
  /** "Not a break" on a likely break. */
  onNotBreak: (tile: number) => void;
  /** Mute this tile, or listen to it, from the tile menu when the director is off. */
  onAudio: (tile: number) => void;
  /** Listen to another game (the break band's shortcut). */
  onListen: (tile: number) => void;
  /** The error card's Sources button. */
  onSources: () => void;
  /** Bring back the game the director took off for the one that was just promoted. */
  onKeepOut?: () => void;
  /** A decoded frame for the commercial check and the scorebug reader. */
  onFrame: (tile: number, frame: CapturedFrame) => Promise<unknown>;
  /**
   * The stream failed, or `frozen` (then nothing left is not an error yet): try another source.
   * Rejects when none is left.
   */
  onPlaybackFailed: (tile: number, frozen?: boolean) => Promise<void>;
  /**
   * The stream froze (ez-045), and neither a reload nor another stream of its game helped
   * (ez-054). Hand the tile to another game.
   */
  onStreamFrozen?: (tile: number) => void;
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
  /** "Keep MICH": the button that undoes the promotion, while it is on offer. */
  keep?: string | null;
  /** The only game drawn: no program frame. */
  bare: boolean;
  /** The score and the clock on the picture (Settings). */
  scorebug?: boolean;
  /** Audio follows the director. The picture itself has no audio chip. */
  directorOn: boolean;
  /** Sideways Multiview: tiles are wide enough for the clock, scores and matchup. */
  landscape?: boolean;
  /** How the picture is scaled (Picture menu); null for tiles without a picture. */
  crop: PictureMode | null;
  /** Closed captions on the stream that is heard. */
  captions: boolean;
  /** Its menu is open: it lifts out of the disc's way (ez-072). */
  rise?: Rise | null;
  /** The user asked for another stream or game here, and it is being looked for (ez-084). */
  finding?: boolean;
  /** Where the scorebug may be a bar above or below the picture (ez-083). Absent: in its corner. */
  spot?: WallSpot | null;
  /** The quick controls are up. */
  controlsUp?: boolean;
  /** The best live game to listen to during this tile's break. It is not drawn. */
  listenTo?: { tile: number; label: string } | null;
}

const LONG_PRESS_MS = 500;
const TELL_PLAYER_MS = 1000;

const GIVE_UP_MS = 20_000;

/** At or under this width the scorebug's bar has its smallest sizes (2×2 upright). */
const DENSE_BAR_W = 260;

/** At or under either, the final-score screen is one line and its buttons (2×2 upright, 1+3 sideways). */
const TIGHT_FINAL = { w: 240, h: 160 } as const;

function sourceKey(t: TileView): string {
  return t.source ? JSON.stringify(t.source.kind) : 'none';
}

/** One phone tile: the player surface, the score bug and the break/final/error states. */
export function MobileTile(p: Props) {
  const { tile: t, game: g, role } = p;
  const host = useRef<HTMLDivElement | null>(null);
  const player = useRef<Player | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const media = usePictureSize(surface);
  const [barFits, setBarFits] = useState(true);
  const tried = useRef(new Set<string>());
  const switches = useRef(0);
  const openGame = useRef(t.gameId);
  if (openGame.current !== t.gameId) {
    openGame.current = t.gameId;
    tried.current = new Set();
    switches.current = 0;
    resetFallbackTried(t.index);
  }
  const cb = useRef(p);
  cb.current = p;
  const diagTile = useRef(t);
  diagTile.current = t;
  const key = sourceKey(t);
  const blocked = unplayable(t);
  const freeze = useFreezeRecovery({
    tile: t,
    watching: !blocked && role !== 'hidden',
    reload: () => player.current?.reloadAtLiveEdge?.() ?? false,
    findStream: (tile) => p.onPlaybackFailed(tile, true),
    switchGame: (tile) => p.onStreamFrozen?.(tile),
    setSwitching,
    onFresh: () => {
      tried.current = new Set();
      switches.current = 0;
      resetFallbackTried(t.index);
    },
  });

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
    setSwitching(false);
    const pl = createPlayer(t.source.kind, t.index, { useMpvForTuners: false });
    const sourceId = t.source.id;
    let cancel = false;
    let giveUp = 0;
    let shown: string | null = null;
    const show = (msg: string, changed = false) => {
      if (cancel || shown) return;
      shown = msg;
      setSwitching(false);
      setError(msg);
      if (!changed) freeze.outOfStreams();
    };
    const fail = (msg: string) => {
      if (giveUp) window.clearTimeout(giveUp);
      giveUp = 0;
      if (freeze.failedInSearch(() => show(msg))) {
        recordDiagEvent({ kind: 'fallback', tile: t.index, source: eventSourceName(t), reason: msg });
        return;
      }
      if (!sourceId || tried.current.has(sourceId) || switches.current >= STREAM_FALLBACK_CAP) {
        recordDiagEvent({
          kind: 'fallback',
          tile: t.index,
          source: eventSourceName(t),
          reason: msg,
        });
        show(msg);
        return;
      }
      recordDiagEvent({
        kind: 'fallback',
        tile: t.index,
        source: eventSourceName(t),
        reason: `${DIAG_TEXT.fallbackTrying}: ${msg}`,
      });
      tried.current.add(sourceId);
      // Count the switch before the source change can cancel this effect, so the cap
      // still holds across retries of the same stream-open.
      switches.current += 1;
      setSwitching(true);
      cb.current.onPlaybackFailed(t.index).then(
        () => {
          if (cancel) return;
          setSwitching(false);
          recordDiagEvent({
            kind: 'fallback',
            tile: t.index,
            source: eventSourceName(t),
            reason: DIAG_TEXT.fallbackFound,
          });
        },
        (e: unknown) => {
          const changed = isTileChanged(e);
          if (!changed) {
            recordDiagEvent({
              kind: 'fallback',
              tile: t.index,
              source: eventSourceName(t),
              reason: DIAG_TEXT.fallbackNone,
            });
          }
          show(msg, changed);
        },
      );
    };
    pl.onError?.((msg) => (pl.backend === 'hls' ? fail(msg) : !cancel && setError(msg)));
    pl.attach(el);
    player.current = pl;
    if (pl.backend === 'hls') {
      giveUp = window.setTimeout(() => {
        const v = el.querySelector('video');
        if (!v || v.readyState < 1) fail(STREAM_ERRORS.timeout);
      }, GIVE_UP_MS);
      // Once it has started, a freeze reload has its own wait (ez-054).
      el.querySelector('video')?.addEventListener('loadeddata', () => {
        if (giveUp) window.clearTimeout(giveUp);
        giveUp = 0;
      });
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
    if (blocked || role === 'hidden') return;
    const kind = t.source?.kind.kind;
    if (kind !== 'stream_url' && kind !== 'tuner') return;
    let watch = emptyFreezeWatch();
    let wasFrozen = false;
    const id = window.setInterval(() => {
      const video = host.current?.querySelector('video');
      if (!video) return;
      const now = Date.now();
      const step = freezeTick(watch, {
        now,
        currentTime: video.currentTime,
        paused: video.paused,
        readyState: video.readyState,
        loading: video.readyState < 2,
        failed: error != null,
        retrying: switching,
        hidden: document.hidden,
      });
      watch = step.watch;
      const tile = diagTile.current;
      const play = playbackFromFlags({
        hasSource: !!tile.source,
        error,
        switching,
        frozen: step.frozen,
        readyState: video.readyState,
      });
      reportTilePlayback(t.index, play.state, play.detail);
      if (step.frozen && !wasFrozen) {
        recordDiagEvent({
          kind: 'freeze',
          tile: t.index,
          source: eventSourceName(tile),
          reason: DIAG_TEXT.freezeReason,
        });
      }
      wasFrozen = step.frozen;
      const stuck = freeze.reloadStuck({
        now,
        readyState: video.readyState,
        hidden: document.hidden,
        idle: error != null || switching,
      });
      if (step.frozen || stuck) {
        // What comes next gets the same time to start as a stream that was just opened.
        watch = emptyFreezeWatch();
        freeze.frozen(video);
      }
    }, FREEZE_POLL_MS);
    return () => window.clearInterval(id);
  }, [blocked, role, key, t.index, error, switching, attempt, t.source?.kind.kind, freeze]);

  useEffect(() => {
    cb.current.onStreamError(t.index, error != null);
    return () => cb.current.onStreamError(t.index, false);
  }, [error, t.index]);

  useEffect(
    () => () => {
      clearTilePlayback(t.index);
      resetFallbackTried(t.index);
    },
    [t.index],
  );
  const hasSource = t.source != null;
  const decoded = t.source?.kind.kind === 'stream_url' || t.source?.kind.kind === 'tuner';
  useEffect(() => {
    if (!hasSource || blocked) {
      reportTilePlayback(t.index, 'idle');
    } else if (error) {
      reportTilePlayback(t.index, 'error', error);
    } else if (switching) {
      reportTilePlayback(t.index, 'loading');
    } else if (role === 'hidden') {
      reportTilePlayback(t.index, 'idle');
    } else if (!decoded) {
      reportTilePlayback(t.index, 'playing');
    } else {
      reportTilePlayback(t.index, 'loading');
    }
  }, [t.index, hasSource, decoded, error, switching, blocked, role]);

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
  const tellPlayer = useStable(() => {
    const pl = player.current;
    if (!pl) return;
    // The engine decides who is heard (R1–R11); master mute and volume are a gain on top.
    pl.setMuted(!t.audible || p.masterMuted || (role === 'hidden' && commercial));
    pl.setVolume(p.masterVolume / 100);
    pl.setQuality(role === 'main' || role === 'pip' ? 'featured' : 'small');
    pl.setMaxHeight?.(p.maxHeight);
    pl.setCaptions?.(p.captions && t.audible);
    if (pl instanceof DemoFieldPlayer) pl.update(g ?? null, commercial);
  });
  useEffect(tellPlayer);
  // The player only applies what its stream already has, so it is told again every second, also while
  // nothing here is drawn. The desktop tile does the same (ez-039).
  useEffect(() => {
    const id = window.setInterval(tellPlayer, TELL_PLAYER_MS);
    return () => window.clearInterval(id);
  }, [tellPlayer]);

  // ---- gestures: tap, long-press (the rotary menu) ----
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
  // The desktop's final-score screen, on every tile that is drawn (ez-073).
  const over = st === 'final' && role !== 'pip' && role !== 'hidden';
  const kept = st === 'final' && !!t.kept;
  const keptCard = useKeptCard(kept);
  const cardUp = over && !kept;
  const bands = tileSize(size?.w ?? null, size?.h ?? null);
  // As on the desktop: what the tile waits for while it has no moving picture (ez-084).
  const asked = useAskedFor(p.finding === true, key);
  const stream = {
    on: hasSource && role !== 'hidden' && !blocked && !cardUp && (!error || asked),
    watched: decoded && !error,
    finding: switching || asked,
    stay: `${key} ${attempt}`,
    video: () => host.current?.querySelector('video') ?? null,
  };
  const tight = over && size != null && (size.w <= TIGHT_FINAL.w || size.h <= TIGHT_FINAL.h);
  // Portrait bench and grid tiles are small. Sideways every tile keeps the clock, scores and matchup.
  const small = !p.landscape && (role === 'bench' || role === 'grid');
  const cls = [
    'm-tile',
    `r-${role}`,
    p.bare && 'bare',
    t.featured && 'pgm',
    p.listening && 'listen',
    heard && 'heard',
    commercial && 'is-break',
    p.pinned && 'is-pinned',
    st === 'final' && 'is-final',
    kept && 'kept',
    p.promoted && 'promoted',
    error && 'is-error',
  ]
    .filter(Boolean)
    .join(' ');
  const rise = role === 'hidden' ? null : p.rise;
  const bk = breakKind(t);
  const spot = p.spot && g && role !== 'pip' && role !== 'hidden' && p.scorebug !== false ? p.spot : null;
  const inset = spot ? pictureInset(spot.tile, media, p.crop) : null;
  // While its menu is open the tile is lifted out of its place, and its scorebug goes with it.
  const place =
    spot && !rise
      ? placeBar({
          inset,
          room: spot.room,
          band: BAR_BAND.phone,
          dockOpen: p.controlsUp === true,
          // The final card fills the tile. A break, a likely break and a kept final are along its foot.
          covered: cardUp ? 'all' : st === 'live' ? null : 'bottom',
        })
      : null;
  const bugOut = place != null && barFits;
  // Where the picture is, for the outline and what is written on it (`--pic-x` and `--pic-y` in mobile.css).
  // The final card fills the tile, so then the tile is the picture.
  const shape = cardUp ? null : pictureShape(media, p.crop);
  const style = {
    order: p.position,
    ...(shape == null ? { '--pic-x': '0px', '--pic-y': '0px' } : { '--pic-ratio': shape }),
    ...(size ? { '--tile-w': `${size.w}px`, '--tile-h': `${size.h}px` } : {}),
    ...(rise ? { '--m-rise': `${-rise.up}px` } : {}),
  } as CSSProperties;

  return (
    <div
      ref={host}
      className={cls}
      style={style}
      data-tile={t.index}
      data-pos={p.position}
      data-crop={p.crop ?? undefined}
      data-rise={rise ? (rise.clear ? 'over' : 'under') : undefined}
      data-wide={rise?.wide ? '1' : undefined}
      data-tight={tight ? '1' : undefined}
      data-bug={bugOut ? 'out' : undefined}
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
      <div ref={surface} className="m-surface" />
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
      {role !== 'pip' && g && !bugOut && <Bug t={t} g={g} small={small} score={p.scorebug !== false} />}
      {spot && g && place && (
        <BarSlot layer={spot.layer} at={spot.at}>
          <BugBar t={t} g={g} small={small} width={spot.at.w} place={place} onFit={setBarFits} />
        </BarSlot>
      )}
      {role !== 'pip' && !g && t.source && (
        <div className="m-bug">
          <span className="lbl">{t.source.label}</span>
        </div>
      )}
      {p.pinned && role !== 'pip' && (
        <span className="m-pinb" title="Pinned">
          <Icon name="pin" />
          <span className="sr-only">Pinned</span>
        </span>
      )}
      {(p.promoted || p.keep) && role !== 'pip' && (
        <span className="m-stamp">
          {p.promoted && <span aria-hidden="true">Director · in</span>}
          {p.keep && (
            <button type="button" onClick={() => p.onKeepOut?.()}>
              {p.keep}
            </button>
          )}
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
      {cardUp && (
        <FinalCard
          touch
          tile={t}
          game={g}
          size={bands}
          now={p.now}
          soundBack={p.listening || !!t.hadAudio}
          onKeep={() => p.onKeep(t.index)}
          onRemove={() => p.onRemove(t.index)}
        />
      )}
      {over && kept && (
        <KeptFinalTag
          soundOn={heard}
          compact={bands.compact}
          expanded={keptCard.open}
          onClose={() => p.onRemove(t.index)}
        />
      )}
      <FindingPill stream={stream} tile={t.index} width={size?.w} corner={st === 'live'} />
      {/* As on the desktop, a final's score is over its stream's error. */}
      {error && !cardUp && (
        <div className="m-note err" role="status">
          <b>Stream won’t play</b>
          <span>{error}</span>
          <span className="m-note-a">
            <button
              type="button"
              className="m-btn sm"
              onClick={() => {
                tried.current = new Set();
                switches.current = 0;
                setAttempt((n) => n + 1);
              }}
            >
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

/** What the score bug says, in the picture's corner and as a bar outside it. */
function bugText(t: TileView, g: GameView, small: boolean) {
  const st = t.brk.state;
  // An MMA card's situation is the two names already here, so this says what kind of bout it is.
  const about = g.fightCard ? boutTag(g) : isFootball(g) ? '' : g.situationLabel;
  return {
    hide: !!g.scorePending || g.status === 'scheduled',
    clock: st !== 'final' ? t.screenClock || g.clockLabel : g.status === 'postponed' ? 'PPD' : 'FINAL',
    sit: !small && st === 'live' && !g.scorePending ? about : '',
    won: winnerSide(g),
    ...sidesNow(g),
  };
}

/**
 * Score bug: team slabs with marks and scores, and the clock (ez-040: no tile number,
 * and no down and distance). A sport whose situation is short (outs, power play, the bout) has it under
 * them on the big tile. Without `score` the stream's own score box stays clear.
 */
function Bug({ t, g, small, score }: { t: TileView; g: GameView; small: boolean; score: boolean }) {
  const { hide, clock, sit, won, away, home } = bugText(t, g, small);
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
  // Football always keeps the game clock (quarter and time), including on a small tile and when
  // the scorebug is off. Other sports drop the clock only on a small portrait tile.
  const showClock = !!clock && (isFootball(g) || !small);
  const clockEl = showClock ? <span className="clk">{clock}</span> : null;
  if (!score)
    return isFootball(g) && clockEl ? (
      <div className="m-bug" aria-hidden="true">
        {clockEl}
      </div>
    ) : null;
  return (
    <div className="m-bug" aria-hidden="true" data-card={g.fightCard ? '' : undefined}>
      {team('away', away, g.awayScore, g.homeScore)}
      {team('home', home, g.homeScore, g.awayScore)}
      {clockEl}
      {sit && <span className="dd">{sit}</span>}
    </div>
  );
}

/** Football keeps the clock: a line too long for both has no logos. */
const FOOTBALL_DROPS: readonly BarPart[] = ['logo'];
const BAR_DROPS: readonly BarPart[] = ['situation', 'clock', 'logo'];

/** The same score bug as a bar above or below the picture (ez-083). It has room for every sport's clock. */
function BugBar({
  t,
  g,
  small,
  width,
  place,
  onFit,
}: {
  t: TileView;
  g: GameView;
  small: boolean;
  width: number;
  place: BarPlace;
  onFit: (fits: boolean) => void;
}) {
  const { hide, clock, sit, won, away, home } = bugText(t, g, small);
  const team = (side: 'away' | 'home', tm: GameView['home'], score: number): BarTeam => ({
    team: tm,
    won: won === side,
    out: won != null && won !== side,
    score: g.fightCard ? null : hide ? '–' : score,
  });
  return (
    <ScoreBar
      tile={t.index}
      place={place}
      size={width <= DENSE_BAR_W ? 'dense' : 'phone'}
      away={team('away', away, g.awayScore)}
      home={team('home', home, g.homeScore)}
      card={!!g.fightCard}
      drops={isFootball(g) ? FOOTBALL_DROPS : BAR_DROPS}
      onFit={onFit}
    >
      {clock ? <span className="clk">{clock}</span> : null}
      {sit ? <span className="dd">{sit}</span> : null}
    </ScoreBar>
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
