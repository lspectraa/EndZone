import { forwardRef, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { BaseballView, Caption as CaptionT, DwellView, GameView, TileView } from '../types';
import { canEmbed } from '../lib/embed';
import { tileSize, type Quality, type TileSize } from '../lib/multiview';
import { boutTag, sidesNow, winnerSide } from '../lib/fightCard';
import { gameName, gameOff, inningMark, tileAriaLabel } from '../lib/format';
import {
  PICTURE_MODES,
  PICTURE_TEXT,
  defaultPicture,
  loadPicture,
  ownPicture,
  pictureHint,
  pictureKey,
  pictureLabel,
  saveDefaultPicture,
  savePicture,
  usePictures,
  type PictureMode,
} from '../lib/picture';
import { createPlayer, DemoFieldPlayer, webPlayable, type CapturedFrame, type Player } from '../players';
import { STREAM_ERRORS } from '../players/hlsPlayer';
import { emptyFreezeWatch, FREEZE_POLL_MS, freezeTick } from '../players/freeze';
import {
  STREAM_FALLBACK_CAP,
  clearFailedPlayback,
  failedForGame,
  fallbackWasTried,
  isTileChanged,
  noteFallbackTried,
  noteGameSource,
  rememberFailedSource,
  resetFallbackTried,
} from '../lib/streamFallback';
import {
  TILE_SKIP_CLICK_MS,
  tileDragBlocked,
  tileDragStarted,
  tileIndexAt,
  tileSkipClickActive,
} from '../lib/tileDrag';
import { useFreezeRecovery } from '../lib/freezeRecovery';
import { useAskedFor } from '../lib/streamSearch';
import { BAR_BAND, pictureInset, placeBar, type BarPlace, type Room } from '../lib/scorebar';
import type { Rect } from '../lib/slots';
import { DIAG_TEXT, eventSourceName, playbackFromFlags } from '../lib/diagnostics';
import { clearTilePlayback, recordDiagEvent, reportTilePlayback } from '../lib/diagnosticsStore';
import { COMMERCIAL_CHECK_METER, timingMs } from '../lib/settingsControls';
import { onAndroidShell } from '../bridge/mobileNative';
import { BACK, useBackLayer } from '../lib/backStack';
import { isPadEvent } from '../lib/input/focusNav';
import { useTapReveal } from '../lib/tileControls';
import { useKeptCard } from '../lib/useKeptCard';
import { usePictureSize } from '../lib/usePictureSize';
import { useStable } from '../lib/useStable';
import {
  CheckIcon,
  CloseIcon,
  CommercialIcon,
  EyeIcon,
  MakeMainIcon,
  MuteIcon,
  PictureIcon,
  PinOutlineIcon,
  PlayIcon,
  PlugIcon,
  RefreshIcon,
  SpeakerIcon,
  SwapIcon,
  UnpinIcon,
} from './icons';
import { FindingPill } from './FindingPill';
import { BarSlot, ScoreBar, type BarPart, type BarTeam } from './ScoreBar';
import { TeamLogo } from './TeamLogo';
import { BreakLowerThird, FinalCard, KeptFinalTag, LikelyChip } from './TileOverlays';

export interface TileActions {
  onPin: (tile: number) => void;
  /** Click: feature this tile without pinning it. */
  onFeature: (tile: number) => void;
  onBack: (tile: number) => void;
  onNotBreak: (tile: number) => void;
  onOpenProvider: (tile: number, url: string) => void;
  onFocusTile: (tile: number) => void;
  /** Open Settings › Sources (recovery for a stream that won't play). */
  onOpenSources?: () => void;
  /** A decoded frame, about once a second, including while the game is on. Provider windows never call this. */
  onFrame?: (tile: number, frame: CapturedFrame) => void | Promise<unknown>;
  /** Mute this tile, or give it the audio if it is muted. */
  onToggleMute: (tile: number) => void;
  /** Take the stream off this tile. */
  onRemove: (tile: number) => void;
  /** Forget the learned scorebug and search the picture again. */
  onResetScorebug?: (tile: number) => void;
  /** `on` turns commercial detection on for this stream. */
  onToggleCommercials?: (tile: number, on: boolean) => void;
  /** Search again and replace this tile's stream with a different address. */
  onFindAnother?: (tile: number) => void;
  /** Keep watching a final: stops its 1-minute auto-close; it stays until the user closes it. */
  onKeep: (tile: number) => void;
  /**
   * The stream failed to load. Try another source for this game.
   * Resolve when a different source was put on the tile. Reject when none is left,
   * and the tile then shows the error. `frozen` is a stream that stopped rather than failed: when
   * nothing is left the tile can still go to another game, so that is not an error to report.
   */
  onPlaybackFailed?: (tile: number, frozen?: boolean) => void | Promise<void>;
  /**
   * The stream froze (ez-045), and neither a reload nor another stream of its game helped
   * (ez-054). Hand the tile to another game.
   */
  onStreamFrozen?: (tile: number) => void;
  /** Make this tile the main game (it also pins, so the director won't switch straight away). */
  onMakeMain?: (tile: number) => void;
  /** Open the swap picker for this tile (`liveOnly` from a final card). */
  onSwap?: (tile: number, anchor: DOMRect | null, liveOnly: boolean) => void;
  /** Desktop: drop this tile onto another to trade places (ez-063). */
  onTrade?: (from: number, to: number) => void;
  /** Desktop drag hover, so the drop target can show feedback. */
  onTileDrag?: (from: number | null, over: number | null) => void;
  /** True while this tile is the drop target of a drag. */
  dropTarget?: boolean;
  /** True while this tile is being dragged. */
  dragging?: boolean;
}

interface Props extends TileActions {
  tile: TileView;
  game: GameView | undefined;
  /** For the "Why we're here" card, which is off: nothing is drawn from these three. */
  caption?: CaptionT | null;
  dwell?: DwellView | null;
  captionDelayed?: boolean;
  style?: CSSProperties;
  useMpvForTuners: boolean;
  /** How often to sample the picture for the commercial check (ms; Settings → Timing). */
  breakCheckMs?: number;
  /** Slot size from the stage. Measured from the element when absent. */
  size?: { w: number; h: number } | null;
  /**
   * Where the scorebug may be a bar above or below the picture (ez-083): the tile's place on the stage,
   * the free space around it, and the layer over the tiles. Absent: it is in the picture's corner.
   */
  bar?: { at: Rect; room: Room; layer: HTMLElement } | null;
  /** The control bar is up. */
  controlsUp?: boolean;
  /** The layout's own picture, until the user sets a default. Absent: fill. */
  pictureDefault?: PictureMode;
  /** Off-screen (past the layout's count): kept warm, hidden and muted. */
  offscreen?: boolean;
  /**
   * Game Mode: stop this tile's stream (off-screen, or the app is hidden and this isn't the tile
   * you hear). Only streams decoded in the app stop; provider windows and mpv are left alone.
   */
  suspended?: boolean;
  /** A new value reconnects the stream (after a suspend or a long time hidden). */
  epoch?: number;
  /**
   * The app is hidden or its window minimized: no picture samples until it is shown again. The
   * engine restarts its scorebug counts on the first sample after the gap (ez-006).
   */
  away?: boolean;
  /** False when no system text engine reads the OCR bands (Settings `systemText`, ez-006). */
  systemText?: boolean;
  /** The user asked for another stream or game here, and it is being looked for (ez-084). */
  finding?: boolean;
  /** Slot 0 of a 1 + N layout: the large main tile. */
  isMain?: boolean;
  /** Engine clock, for time in break. Left out while the game is on. */
  now?: number;
  audioTile?: number | null;
  /** One volume for every stream, 0–100. */
  masterVolume?: number;
  masterMuted?: boolean;
  quality?: Quality;
  captions?: boolean;
  popOut?: boolean;
  /** Bottom inset (px) that keeps on-tile buttons clear of the control bar or strip. */
  safe?: number;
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
      <span className="qc clk inn">{inningMark(g, b)}</span>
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

interface BugProps {
  t: TileView;
  g: GameView;
  clock?: string | null;
  size: TileSize;
}

/** What the score bug says, in the picture's corner and as a bar outside it. */
function bugText({ t, g, clock, size }: BugProps) {
  const st = t.brk.state;
  const live = st === 'live' || st === 'likely_break';
  const fin = st === 'final';
  let label = clock || g.clockLabel;
  if (fin) label = g.status === 'postponed' ? 'PPD' : 'FINAL';
  else if (st === 'break' && !t.brk.halftime) label = `${label} · BRK`;
  // A card's situation is the two names already here, so this says what kind of bout it is.
  const situation = g.fightCard ? boutTag(g) : g.situationLabel;
  const dd = live && !size.compact && situation && !g.baseball && !g.scorePending ? situation : '';
  return {
    fin,
    label,
    dd: dd && t.redZone ? `▲ ${dd}` : dd,
    ball: live && !size.compact && !g.scorePending ? g.possession : null,
    hideScore: !!g.scorePending,
    won: winnerSide(g),
    ...sidesNow(g),
  };
}

/** The per-tile score bug (top-left): team slabs with marks, clock, situation. */
function Bug(p: BugProps) {
  const { t, g, size } = p;
  const { fin, label, dd, ball, hideScore, won, away, home } = bugText(p);
  const mark = size.tiny ? 18 : size.compact ? 20 : 26;
  const team = (tm: GameView['home'], s: number, o: number, side: 'home' | 'away') => (
    <span
      className={`tm${(!hideScore && s < o) || (won != null && won !== side) ? ' trail' : ''}`}
      style={{ ['--c' as string]: tm.color } as CSSProperties}
    >
      <TeamLogo team={tm} size={mark} />
      {tm.rank && !size.compact ? <sup>{tm.rank}</sup> : null}
      <b className="ab">{tm.abbr}</b>
      {ball === side ? <i className="pos" /> : null}
      {won === side ? <i className="won">W</i> : null}
      {g.fightCard ? null : <s className="sc">{hideScore ? '–' : s}</s>}
    </span>
  );
  const b = g.baseball;
  const dh = b?.doubleheaderGame;
  return (
    <div className="bug" aria-hidden="true" data-card={g.fightCard ? '' : undefined}>
      {team(away, g.awayScore, g.homeScore, 'away')}
      {team(home, g.homeScore, g.awayScore, 'home')}
      {b && g.status === 'in_progress' ? (
        <BaseballBug g={g} b={b} compact={size.compact} />
      ) : (
        <span className={`qc clk${fin ? ' fin' : ''}`}>{label}</span>
      )}
      {dh ? <span className="dh">G{dh}</span> : null}
      {dd ? <span className={`dd${t.redZone ? ' rz' : ''}`}>{dd}</span> : null}
    </div>
  );
}

const BAR_DROPS: readonly BarPart[] = ['rank', 'situation', 'clock', 'logo'];

/** The same score bug as a bar above or below the picture (ez-083). */
function BugBar(p: BugProps & { place: BarPlace; onFit: (fits: boolean) => void }) {
  const { t, g, size } = p;
  const { label, dd, ball, hideScore, won, away, home } = bugText(p);
  const team = (side: 'home' | 'away', tm: GameView['home'], score: number): BarTeam => ({
    team: tm,
    rank: size.compact ? null : tm.rank,
    ball: ball === side,
    won: won === side,
    out: won != null && won !== side,
    score: g.fightCard ? null : hideScore ? '–' : score,
  });
  const b = g.baseball;
  const dh = b?.doubleheaderGame;
  return (
    <ScoreBar
      tile={t.index}
      place={p.place}
      size={size.tiny ? 'tiny' : size.compact ? 'compact' : 'wide'}
      away={team('away', away, g.awayScore)}
      home={team('home', home, g.homeScore)}
      card={!!g.fightCard}
      drops={BAR_DROPS}
      onFit={p.onFit}
    >
      {b && g.status === 'in_progress' ? (
        <BaseballBug g={g} b={b} compact={size.compact} />
      ) : label ? (
        <span className="clk">{label}</span>
      ) : null}
      {dh ? <span className="dh">G{dh}</span> : null}
      {dd ? <span className={`dd${t.redZone ? ' rz' : ''}`}>{dd}</span> : null}
    </ScoreBar>
  );
}

/** Where the Picture menu opens: under the tile's own button, or where the tile's menu was. */
type CropSpot = { button: HTMLElement } | { x: number; y: number; keyboard: boolean };

const TELL_PLAYER_MS = 1000;
const QUALITY_CAP: Record<Quality, number | null> = { auto: null, '1080': 1080, '720': 720, '480': 480 };

/** One multiview tile: player surface + chrome (bug, actions) + overlays. */
export const Tile = forwardRef<HTMLDivElement, Props>(function Tile(p, outerRef) {
  const { tile: t, game: g } = p;
  const host = useRef<HTMLDivElement | null>(null);
  const player = useRef<Player | null>(null);
  const box = useSize(host);
  const w = p.size?.w ?? (box.known ? box.width : null);
  const h = p.size?.h ?? (box.known ? box.height : null);
  const size = tileSize(w, h);
  const key = sourceKey(t);
  const [playError, setPlayError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const tried = useRef(new Set<string>());
  const switches = useRef(0);
  const openGame = useRef(t.gameId);
  /** Retry plays the current source even if it failed earlier in the slate. */
  const retrying = useRef(false);
  const skipClickUntil = useRef(0);
  const drag = useRef<{ x: number; y: number; pointer: number; active: boolean } | null>(null);
  if (openGame.current !== t.gameId) {
    openGame.current = t.gameId;
    tried.current = new Set();
    switches.current = 0;
    resetFallbackTried(t.index);
  }
  const onFrame = useRef(p.onFrame);
  onFrame.current = p.onFrame;
  const diagTile = useRef(t);
  diagTile.current = t;
  const [menu, setMenu] = useState<{ x: number; y: number; keyboard?: boolean } | null>(null);
  const cropId = pictureKey(t.source?.id, t.index);
  const pictures = usePictures();
  const crop = loadPicture(cropId, p.pictureDefault, pictures);
  const media = usePictureSize(host);
  const [barFits, setBarFits] = useState(true);
  const [cropSpot, setCropSpot] = useState<CropSpot | null>(null);
  const closeCrop = useCallback(() => setCropSpot(null), []);
  const cropOpen = cropSpot != null && 'button' in cropSpot;
  const tap = useTapReveal(host, '.tact', () => tileSkipClickActive(skipClickUntil.current));
  const swapBtn = useRef<HTMLButtonElement>(null);
  const [loudnessActive, setLoudnessActive] = useState<boolean | undefined>(undefined);
  const keptFinal = t.brk.state === 'final' && !!t.kept;
  const keptCard = useKeptCard(keptFinal);

  // Streams the app decodes itself can be stopped and reconnected (Steam Deck Game Mode, ez-002).
  const decoded =
    (t.source?.kind.kind === 'stream_url' || t.source?.kind.kind === 'tuner') &&
    !(t.source.kind.kind === 'tuner' && p.useMpvForTuners);
  const stopped = decoded && p.suspended === true;
  const life = decoded ? `${p.epoch ?? 0}` : '';
  const freeze = useFreezeRecovery({
    tile: t,
    watching: decoded && !stopped && !p.offscreen,
    reload: () => player.current?.reloadAtLiveEdge?.() ?? false,
    findStream: (tile) => p.onPlaybackFailed?.(tile, true),
    switchGame: (tile) => p.onStreamFrozen?.(tile),
    setSwitching,
    onFresh: () => {
      tried.current = new Set();
      switches.current = 0;
      resetFallbackTried(t.index);
    },
  });
  useEffect(() => {
    const read = () => setLoudnessActive(player.current?.loudnessActive);
    read();
    const id = window.setInterval(read, 500);
    return () => window.clearInterval(id);
  }, [key, attempt, stopped, life]);
  // Player lifecycle follows the source (and "Retry" after a playback error).
  useEffect(() => {
    const el = host.current;
    if (!el || !t.source || stopped) return;
    setPlayError(null);
    setSwitching(false);
    const pl = createPlayer(t.source.kind, t.index, { useMpvForTuners: p.useMpvForTuners });
    const sourceId = t.source.id;
    const address =
      t.source.kind.kind === 'stream_url' || t.source.kind.kind === 'tuner' ? t.source.kind.url : '';
    const kind = t.source.kind.kind;
    let giveUp = 0;
    let cancel = false;
    let shown: string | null = null;
    const gameId = t.gameId;
    const rememberFail = () => {
      if (gameId && (sourceId || address)) rememberFailedSource(gameId, sourceId ?? '', address);
    };
    const show = (msg: string, changed = false) => {
      if (cancel || shown) return;
      shown = msg;
      setSwitching(false);
      setPlayError(msg);
      if (!changed) freeze.outOfStreams();
    };
    // Ask for another source before showing the error. Tried addresses and a cap keep this
    // from looping; the overlay is for when nothing else is left.
    const fail = (msg: string) => {
      if (giveUp) {
        window.clearTimeout(giveUp);
        giveUp = 0;
      }
      if (freeze.failedInSearch(() => show(msg))) {
        recordDiagEvent({ kind: 'fallback', tile: t.index, source: eventSourceName(t), reason: msg });
        return;
      }
      const tryNext =
        (pl.backend === 'hls' || pl.backend === 'unsupported') &&
        !!sourceId &&
        !tried.current.has(sourceId) &&
        !fallbackWasTried(t.index, sourceId) &&
        switches.current < STREAM_FALLBACK_CAP;
      if (!tryNext) {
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
      noteFallbackTried(t.index, sourceId);
      rememberFail();
      const pending = p.onPlaybackFailed?.(t.index);
      if (pending == null) {
        show(msg);
        return;
      }
      // Count the switch before the source change can cancel this effect, so the cap
      // still holds across retries of the same stream-open.
      switches.current += 1;
      setSwitching(true);
      void Promise.resolve(pending).then(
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
    let skipped = false;
    pl.onError?.((msg) => {
      if (cancel || skipped) return;
      if (pl.backend === 'hls' || pl.backend === 'unsupported') fail(msg);
      else setPlayError(msg);
    });
    if (gameId) noteGameSource(gameId, sourceId ?? '', address);
    const startPlayback = () => {
      if (cancel) return;
      skipped = false;
      pl.attach(el);
      player.current = pl;
      setLoudnessActive(pl.loudnessActive);
      const video = el.querySelector('video');
      const onPlaying = () => {
        // It did start. A freeze reload later on has its own wait (ez-054).
        if (giveUp) window.clearTimeout(giveUp);
        giveUp = 0;
        if (cancel || !gameId) return;
        clearFailedPlayback(gameId, sourceId ?? '', address);
      };
      video?.addEventListener('playing', onPlaying);
      video?.addEventListener('loadeddata', onPlaying);
      if (pl.backend === 'hls' && (kind === 'stream_url' || kind === 'tuner')) {
        // A stream that never delivers a frame is the same as a fatal error.
        giveUp = window.setTimeout(() => {
          const media = el.querySelector('video');
          if (media && media.readyState >= 1) return;
          fail(STREAM_ERRORS.timeout);
        }, 20_000);
      }
      if (pl.backend === 'unsupported' && (kind === 'stream_url' || kind === 'tuner')) {
        fail(STREAM_ERRORS.network);
      }
    };
    // Reopening a game later in the slate: try other sources first. Do not bump the TTL.
    // Failed sources stay in the candidate list and play last if nothing else is left.
    const alreadyTried = !!sourceId && (tried.current.has(sourceId) || fallbackWasTried(t.index, sourceId));
    const skipKnownFail =
      !retrying.current &&
      !!gameId &&
      !!sourceId &&
      !alreadyTried &&
      switches.current < STREAM_FALLBACK_CAP &&
      failedForGame(gameId, sourceId, address) &&
      (pl.backend === 'hls' || pl.backend === 'unsupported') &&
      !!p.onPlaybackFailed;
    retrying.current = false;
    if (skipKnownFail) {
      skipped = true;
      tried.current.add(sourceId);
      noteFallbackTried(t.index, sourceId);
      switches.current += 1;
      setSwitching(true);
      void Promise.resolve(p.onPlaybackFailed?.(t.index)).then(
        () => {
          if (cancel) return;
          setSwitching(false);
        },
        () => {
          if (cancel) return;
          setSwitching(false);
          // Nothing else left: play this failed source last rather than dead-ending.
          startPlayback();
        },
      );
      return () => {
        cancel = true;
        if (giveUp) window.clearTimeout(giveUp);
        pl.destroy();
        player.current = null;
      };
    }
    startPlayback();
    return () => {
      cancel = true;
      if (giveUp) window.clearTimeout(giveUp);
      pl.destroy();
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t.index, p.useMpvForTuners, attempt, stopped, life]);

  useEffect(
    () => () => {
      clearTilePlayback(t.index);
      resetFallbackTried(t.index);
    },
    [t.index],
  );
  const hasSource = t.source != null;
  useEffect(() => {
    if (!hasSource) {
      reportTilePlayback(t.index, 'idle');
    } else if (playError) {
      reportTilePlayback(t.index, 'error', playError);
    } else if (switching) {
      reportTilePlayback(t.index, 'loading');
    } else if (stopped || p.offscreen) {
      reportTilePlayback(t.index, 'idle');
    } else if (!decoded) {
      reportTilePlayback(t.index, 'playing');
    } else {
      // Retry/recover: drop a stale error until the freeze poll reports playing or frozen.
      reportTilePlayback(t.index, 'loading');
    }
  }, [t.index, hasSource, playError, switching, decoded, stopped, p.offscreen]);

  const st = t.brk.state;
  // Sample the whole time a decoded stream is up. A commercial has to be visible before any
  // data feed has called a stoppage, and with no feed at all. A linear channel is never read
  // (`Engine::frame_due`), so it is not captured either.
  const kindName = t.source?.kind.kind;
  const sample =
    p.away !== true &&
    t.detection === 'data_and_scorebug' &&
    !t.linear &&
    (kindName === 'stream_url' || kindName === 'tuner');
  // The engine's interval for this tile (the lower-scoring half samples at half rate), else
  // the Settings value.
  const checkMs = t.sampleMs || timingMs(COMMERCIAL_CHECK_METER, p.breakCheckMs);
  const bands = p.systemText !== false;
  useEffect(() => {
    if (!sample) return;
    let busy = false;
    const timer = window.setInterval(() => {
      // Read here, not when the effect runs: a source that failed before is attached only after
      // the search for another one comes back empty (ez-069).
      const pl = player.current;
      if (busy || pl?.backend !== 'hls') return;
      const frame = pl.captureFrame?.({ bands });
      if (!frame) return;
      const sent = onFrame.current?.(t.index, frame);
      if (sent != null && typeof (sent as Promise<unknown>).then === 'function') {
        busy = true;
        void Promise.resolve(sent).finally(() => {
          busy = false;
        });
      }
    }, checkMs);
    return () => window.clearInterval(timer);
  }, [sample, key, t.index, attempt, checkMs, bands, stopped, life]);

  useEffect(() => {
    if (!decoded || stopped || p.offscreen) return;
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
        failed: playError != null,
        retrying: switching,
        hidden: document.hidden,
      });
      watch = step.watch;
      const tile = diagTile.current;
      const play = playbackFromFlags({
        hasSource: !!tile.source,
        error: playError,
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
        idle: playError != null || switching,
      });
      if (step.frozen || stuck) {
        // What comes next gets the same time to start as a stream that was just opened.
        watch = emptyFreezeWatch();
        freeze.frozen(video);
      }
    }, FREEZE_POLL_MS);
    return () => window.clearInterval(id);
  }, [decoded, stopped, p.offscreen, key, t.index, playError, switching, attempt, life, freeze]);

  const masterMuted = p.masterMuted ?? false;
  const volume = (p.masterVolume ?? 100) / 100;
  const quality = p.quality ?? 'auto';
  const tellPlayer = useStable(() => {
    const pl = player.current;
    if (!pl) return;
    // R1 (engine `audible`) decides who is heard; the master mute/volume is a client gain on
    // top, and an off-screen tile waits muted.
    pl.setMuted(!t.audible || masterMuted || !!p.offscreen);
    pl.setVolume(volume);
    pl.setQuality(t.featured ? 'featured' : 'small');
    pl.setMaxHeight?.(QUALITY_CAP[quality]);
    pl.setCaptions?.(!!p.captions && t.audible);
    pl.setPictureInPicture?.(!!p.popOut && t.audible);
    // The demo picture shows a sample commercial during a commercial only; the stream stays
    // visible under the lower-third.
    // A pinned game keeps its picture through a commercial. The lower-third still says it's off.
    if (pl instanceof DemoFieldPlayer) pl.update(g ?? null, st === 'break' && !t.brk.halftime && !t.pinned);
  });
  useEffect(tellPlayer);
  // A stream has its quality levels, captions and sound graph some time after it starts, and the player
  // only applies what it has. So it is told again every second, also while nothing here is drawn (ez-039).
  useEffect(() => {
    const id = window.setInterval(tellPlayer, TELL_PLAYER_MS);
    return () => window.clearInterval(id);
  }, [tellPlayer]);

  const off = gameOff(st);
  const kept = st === 'final' && !!t.kept;
  const isAudioTile = p.audioTile === t.index;
  const heard = t.audible && !masterMuted && !playError;
  const cls = [
    'tile',
    t.featured && 'featured',
    t.featured && 'pgm',
    st === 'break' && 'is-break',
    st === 'halftime' && 'is-half',
    st === 'intermission' && 'is-intermission',
    st === 'delay' && 'is-delay',
    st === 'final' && 'is-final',
    kept && 'kept',
    st === 'likely_break' && 'is-likely',
    t.pinned && 'is-pinned',
    t.redZone && st === 'live' && 'redzone',
    t.scoringPosition && st === 'live' && 'risp',
    t.audible && 'audible',
    heard && 'aud',
    size.mid && 's-mid',
    size.compact && 'compact s-cmp',
    size.tiny && 's-tiny',
    size.short && 's-short',
    p.offscreen && 'offscreen',
    playError && 'is-error',
    p.dropTarget && 'is-drop',
    p.dragging && 'is-dragging',
  ]
    .filter(Boolean)
    .join(' ');

  const kind = t.source?.kind;
  const tsStream = (kind?.kind === 'tuner' || kind?.kind === 'stream_url') && !webPlayable(kind.url);
  const hasPicture =
    kind?.kind === 'demo' ||
    kind?.kind === 'video_embed' ||
    ((kind?.kind === 'stream_url' || kind?.kind === 'tuner') && !tsStream);
  // What the tile waits for while it has no moving picture (ez-084). An error card and a final score
  // explain themselves; only a search the user asked for shows over the card.
  const asked = useAskedFor(p.finding === true, key);
  const stream = {
    on: t.source != null && !p.offscreen && !stopped && (!playError || asked) && (st !== 'final' || kept),
    watched: decoded && !tsStream && !playError,
    finding: switching || asked,
    stay: `${key} ${attempt} ${life}`,
    video: () => host.current?.querySelector('video') ?? null,
  };
  // The final card fills the tile, over the picture's own black too.
  const cardFills = st === 'final' && !kept;
  const inset = p.bar && g ? pictureInset(p.bar.at, media, crop) : null;
  const barAt = (dockOpen: boolean) =>
    p.bar && !p.offscreen
      ? placeBar({
          inset,
          room: p.bar.room,
          band: BAR_BAND.desktop,
          dockOpen,
          // A break, a likely break and a kept final are along the tile's foot.
          covered: cardFills ? 'all' : st === 'live' ? null : 'bottom',
        })
      : null;
  const place = barAt(p.controlsUp === true);
  // Where the tile's own controls and the pinned mark start: on the picture wherever the score can be off it.
  // Not by whether the control bar is open now: a press on a tile closes it, and a button that moved
  // during that press would miss its click (ez-082).
  const picTop = inset && !cardFills && barFits && barAt(false) ? inset : 0;
  // And where the stream note stands (ez-084): the scorebug's bar may be in the black under the picture.
  const picBottom = inset && !cardFills ? inset : 0;
  const bug = g && { t, g, clock: st === 'final' ? null : t.screenClock, size };
  const setRefs = (el: HTMLDivElement | null) => {
    host.current = el;
    if (typeof outerRef === 'function') outerRef(el);
    else if (outerRef) outerRef.current = el;
  };
  const style = {
    ...p.style,
    ...(w != null && h != null ? { '--tile-w': `${w}px`, '--tile-h': `${h}px` } : {}),
    '--safe': `${p.safe ?? 0}px`,
    ...(picTop ? { '--pic-top': `${picTop}px` } : {}),
    ...(picBottom ? { '--pic-bottom': `${picBottom}px` } : {}),
  } as CSSProperties;
  return (
    <div
      ref={setRefs}
      className={cls}
      data-crop={crop}
      style={style}
      role="button"
      tabIndex={p.offscreen ? -1 : 0}
      aria-hidden={p.offscreen ? true : undefined}
      inert={p.offscreen ? true : undefined}
      aria-pressed={t.pinned}
      aria-label={tileAriaLabel(t, g)}
      data-tile={t.index}
      onPointerDownCapture={tap.onPointerDownCapture}
      onClickCapture={tap.onClickCapture}
      onClick={(e) => {
        if (tileSkipClickActive(skipClickUntil.current)) {
          skipClickUntil.current = 0;
          return;
        }
        if ((e.target as HTMLElement).closest('button, a, [role="menu"], [role="dialog"]')) return;
        p.onFeature(t.index);
      }}
      onPointerDown={(e) => {
        if (!p.onTrade || p.offscreen || e.button !== 0) return;
        if (tileDragBlocked(e.target)) return;
        drag.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId, active: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId) return;
        if (!d.active && tileDragStarted(e.clientX - d.x, e.clientY - d.y)) {
          d.active = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // jsdom and some webviews have no pointer capture.
          }
          p.onTileDrag?.(t.index, t.index);
        }
        if (d.active) p.onTileDrag?.(t.index, tileIndexAt(e.clientX, e.clientY));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d || d.pointer !== e.pointerId) return;
        if (!d.active) return;
        skipClickUntil.current = Date.now() + TILE_SKIP_CLICK_MS;
        window.setTimeout(() => {
          skipClickUntil.current = 0;
        }, TILE_SKIP_CLICK_MS);
        const over = tileIndexAt(e.clientX, e.clientY);
        p.onTileDrag?.(null, null);
        if (over != null && over !== t.index) p.onTrade?.(t.index, over);
      }}
      onPointerCancel={() => {
        drag.current = null;
        p.onTileDrag?.(null, null);
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button, a')) return;
        p.onMakeMain?.(t.index);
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
          // A controller's A selects the tile and makes it main, like a click (R3 pins it).
          // The keyboard's Enter and Space pin it, as before.
          if (e.key === 'Enter' && isPadEvent(e.nativeEvent)) p.onFeature(t.index);
          else p.onPin(t.index);
        } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          // The tile's menu from the keyboard (and a controller's View button): every tile action.
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.left + 12, y: r.top + 12, keyboard: true });
        }
      }}
    >
      {kind?.kind === 'provider_window' && (
        <div className="player-note">
          <div>
            <b>Provider window</b>
            Plays in the provider’s own window (remote-control mode). Data-only break detection.
            <br />
            {onAndroidShell() ? (
              // The phone has no provider windows (desktop capability only).
              <span>Opens in the desktop app.</span>
            ) : (
              <button className="btn" onClick={() => p.onOpenProvider(t.index, kind.external_url)}>
                Open window
              </button>
            )}
          </div>
        </div>
      )}
      {kind?.kind === 'video_embed' && w != null && h != null && canEmbed(w, h) && (
        <iframe
          title={`Tile ${t.index + 1} video embed`}
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(kind.video_id)}?mute=1&controls=1`}
          allow="encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
      )}
      {kind?.kind === 'video_embed' && w != null && h != null && !canEmbed(w, h) && (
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
      <FindingPill stream={stream} tile={t.index} width={w} corner={st === 'live'} />
      {playError && (
        <div className="player-note play-error" role="status">
          <div>
            <b>Stream won’t play</b>
            {playError}
            <br />
            <button
              className="btn"
              onClick={() => {
                tried.current = new Set();
                switches.current = 0;
                resetFallbackTried(t.index);
                retrying.current = true;
                setAttempt((n) => n + 1);
              }}
            >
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
      {off && st !== 'final' && (
        <BreakLowerThird
          tile={t}
          game={g}
          now={p.now ?? t.brk.since}
          size={size}
          onBack={() => p.onBack(t.index)}
        />
      )}
      {st === 'final' && !kept && (
        <FinalCard
          tile={t}
          game={g}
          size={size}
          now={p.now}
          soundBack={isAudioTile || !!t.hadAudio}
          onKeep={() => p.onKeep(t.index)}
          onRemove={() => p.onRemove(t.index)}
        />
      )}
      {bug && !(place && barFits) && <Bug {...bug} />}
      {p.bar && (
        <BarSlot layer={p.bar.layer} at={p.bar.at} className={p.dragging ? 'is-dragging' : ''}>
          {bug && place && <BugBar {...bug} place={place} onFit={setBarFits} />}
        </BarSlot>
      )}
      {/* Hidden until the pointer is over this corner, a control in it has focus, or a tap (ez-082). */}
      <div className={`tact${tap.shown || cropOpen ? ' show' : ''}`}>
        {t.pinned && (
          <span className="pinmk" aria-hidden="true">
            <PinOutlineIcon />
          </span>
        )}
        {hasPicture && (
          <button
            type="button"
            className="tb crop"
            aria-haspopup="menu"
            aria-expanded={cropOpen}
            aria-label={`${PICTURE_TEXT.title}: ${pictureLabel(crop)}`}
            title={pictureHint(crop)}
            onClick={(e) => {
              const button = e.currentTarget;
              setMenu(null);
              setCropSpot((open) => (open ? null : { button }));
            }}
          >
            <span aria-hidden="true">{pictureLabel(crop)}</span>
          </button>
        )}
        {p.onMakeMain && !p.isMain && (
          <button
            type="button"
            className="tb"
            aria-label={`Make tile ${t.index + 1} the main game`}
            onClick={() => p.onMakeMain?.(t.index)}
          >
            <MakeMainIcon />
          </button>
        )}
        <button
          type="button"
          className="tb pin"
          aria-pressed={t.pinned}
          aria-label={`${t.pinned ? 'Unpin' : 'Pin'} tile ${t.index + 1}`}
          onClick={() => p.onPin(t.index)}
        >
          <PinOutlineIcon />
        </button>
        {p.onSwap && (
          <button
            ref={swapBtn}
            type="button"
            className="tb"
            aria-haspopup="dialog"
            aria-label={`Swap the game on tile ${t.index + 1}`}
            onClick={() => p.onSwap?.(t.index, swapBtn.current?.getBoundingClientRect() ?? null, false)}
          >
            <SwapIcon />
          </button>
        )}
      </div>
      {kept && (
        <div onPointerLeave={keptCard.dismiss}>
          <KeptFinalTag
            soundOn={heard}
            compact={size.compact}
            expanded={keptCard.open}
            onClose={() => p.onRemove(t.index)}
          />
        </div>
      )}
      {st === 'likely_break' && (
        <LikelyChip tile={t} compact={size.compact} onNotBreak={() => p.onNotBreak(t.index)} />
      )}
      {cropSpot &&
        hasPicture &&
        // Menus render on <body>: the tile's overflow would clip them.
        createPortal(
          <CropMenu
            spot={cropSpot}
            own={ownPicture(cropId, pictures)}
            base={defaultPicture(p.pictureDefault, pictures)}
            onClose={closeCrop}
            onPick={(mode) => {
              savePicture(cropId, mode);
              closeCrop();
            }}
            onDefault={(mode) => {
              saveDefaultPicture(mode);
              closeCrop();
            }}
          />,
          document.body,
        )}
      {menu &&
        createPortal(
          <TileMenu
            tile={t}
            game={g}
            x={menu.x}
            y={menu.y}
            keyboard={menu.keyboard === true}
            onClose={() => setMenu(null)}
            onPin={() => p.onPin(t.index)}
            onToggleMute={() => p.onToggleMute(t.index)}
            onRemove={() => p.onRemove(t.index)}
            onKeep={() => p.onKeep(t.index)}
            onBack={() => p.onBack(t.index)}
            onNotBreak={() => p.onNotBreak(t.index)}
            picture={crop}
            onPicture={
              hasPicture
                ? () => setCropSpot({ x: menu.x, y: menu.y, keyboard: menu.keyboard === true })
                : undefined
            }
            onResetScorebug={p.onResetScorebug ? () => p.onResetScorebug?.(t.index) : undefined}
            onToggleCommercials={
              p.onToggleCommercials ? () => p.onToggleCommercials?.(t.index, t.breaksOff === true) : undefined
            }
            onFindAnother={p.onFindAnother ? () => p.onFindAnother?.(t.index) : undefined}
            onOpenSources={p.onOpenSources}
            loudnessActive={loudnessActive}
            onSwapLive={
              p.onSwap ? () => p.onSwap?.(t.index, new DOMRect(menu.x, menu.y, 0, 0), true) : undefined
            }
          />,
          document.body,
        )}
      {/* The "Why we're here" card stays off. The director still writes the caption. */}
    </div>
  );
});

/**
 * A menu opened from the keyboard or a controller: the item that matches `first` takes focus, and focus
 * goes back to the tile when the menu closes.
 */
function useMenuFocus(ref: React.RefObject<HTMLElement | null>, keyboard: boolean, first: string) {
  useEffect(() => {
    if (!keyboard) return;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ref.current?.querySelector<HTMLElement>(first)?.focus();
    return () => {
      const now = document.activeElement;
      if (back?.isConnected && (now == null || now === document.body)) back.focus();
    };
  }, [ref, keyboard, first]);
}

/** The Picture menu with every row, and the tile's menu with its most, so they stay inside the window. */
const CROP_MENU = { width: 260, height: 360 } as const;
const TILE_MENU_HEIGHT = 520;

/** This tile's picture: the default, or one of its own (ez-071). */
function CropMenu({
  spot,
  own,
  base,
  onClose,
  onPick,
  onDefault,
}: {
  spot: CropSpot;
  /** This tile's own picture, or null while it follows the default. */
  own: PictureMode | null;
  /** The default, for every tile without its own. */
  base: PictureMode;
  onClose: () => void;
  /** Null: use the default. */
  onPick: (mode: PictureMode | null) => void;
  onDefault: (mode: PictureMode) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const button = 'button' in spot ? spot.button : null;
  useMenuFocus(ref, 'keyboard' in spot && spot.keyboard, '[aria-checked="true"]');
  // Esc / B close the menu through the one back handler; the listener below covers a Tile
  // rendered without the app around it.
  useBackLayer(true, onClose, BACK.overlay);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node) || button?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [button, onClose]);
  const { width, height } = CROP_MENU;
  const rect = button?.getBoundingClientRect();
  const x = rect ? rect.right - width : 'x' in spot ? spot.x : 0;
  const y = rect ? rect.bottom + 4 : 'y' in spot ? spot.y : 0;
  const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - height - 8));
  return createPortal(
    <div
      ref={ref}
      className="tile-menu crop-menu"
      role="menu"
      aria-label={PICTURE_TEXT.title}
      style={{ left, top, width }}
    >
      <button type="button" role="menuitemradio" aria-checked={own == null} onClick={() => onPick(null)}>
        <b>{PICTURE_TEXT.useDefault}</b>
        <span>{pictureLabel(base)}</span>
      </button>
      {PICTURE_MODES.map((item) => (
        <button
          key={item}
          type="button"
          role="menuitemradio"
          aria-checked={item === own}
          onClick={() => onPick(item)}
        >
          <b>{pictureLabel(item)}</b>
          <span>{pictureHint(item)}</span>
        </button>
      ))}
      {own && own !== base && (
        <>
          <div className="rule" role="separator" />
          <button type="button" role="menuitem" onClick={() => onDefault(own)}>
            <b>{PICTURE_TEXT.setDefault}</b>
            <span>{PICTURE_TEXT.setDefaultHint}</span>
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}

/** Tile menu copy when Web Audio cannot tap this stream (ez-057). */
export const LOUDNESS_MENU_NOTE = 'This stream isn’t volume-leveled';

function tileMenuLabel(t: TileView, game: GameView | undefined): string {
  const n = `Tile ${t.index + 1}`;
  if (!game) return n;
  return `${n} · ${gameName(game)}`;
}

function TileMenu({
  tile: t,
  game,
  x,
  y,
  keyboard = false,
  onClose,
  onPin,
  onToggleMute,
  onRemove,
  onKeep,
  onBack,
  onNotBreak,
  picture,
  onPicture,
  onResetScorebug,
  onToggleCommercials,
  onFindAnother,
  onOpenSources,
  onSwapLive,
  loudnessActive,
}: {
  tile: TileView;
  game: GameView | undefined;
  x: number;
  y: number;
  /** Opened with the ContextMenu key (or a controller): focus the first item. */
  keyboard?: boolean;
  onClose: () => void;
  onPin: () => void;
  onToggleMute: () => void;
  onRemove: () => void;
  onKeep: () => void;
  onBack: () => void;
  onNotBreak: () => void;
  /** How this tile's picture is drawn now. */
  picture: PictureMode;
  /** Opens the Picture menu. Absent for a tile whose picture the app does not draw. */
  onPicture?: () => void;
  onResetScorebug?: () => void;
  onToggleCommercials?: () => void;
  onFindAnother?: () => void;
  onOpenSources?: () => void;
  onSwapLive?: () => void;
  /** False when this tile's stream is native/cross-origin and not Web-Audio leveled. */
  loudnessActive?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useBackLayer(true, onClose, BACK.overlay);
  useMenuFocus(ref, keyboard, '[role="menuitem"]');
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
  const left = Math.max(8, Math.min(x, window.innerWidth - 348));
  const top = Math.max(8, Math.min(y, window.innerHeight - TILE_MENU_HEIGHT));
  const showLeave = Boolean(t.source || onOpenSources);
  const label = tileMenuLabel(t, game);
  return createPortal(
    <div ref={ref} className="tile-menu ctx" role="menu" aria-label={label} style={{ left, top }}>
      <p className="kick">
        <span className="m">{label}</span>
      </p>
      {t.source && loudnessActive === false && (
        <p className="loudness-note" role="note">
          {LOUDNESS_MENU_NOTE}
        </p>
      )}
      <button type="button" role="menuitem" onClick={() => act(onPin)}>
        {t.pinned ? <UnpinIcon /> : <PinOutlineIcon />}
        <span>{t.pinned ? 'Unpin' : 'Pin'}</span>
      </button>
      <button type="button" role="menuitem" onClick={() => act(onToggleMute)}>
        {t.audible ? <MuteIcon /> : <SpeakerIcon />}
        <span>{t.audible ? 'Mute' : 'Unmute'}</span>
      </button>
      {t.brk.state === 'likely_break' && (
        <button type="button" role="menuitem" onClick={() => act(onNotBreak)}>
          <CheckIcon />
          <span>Not a break</span>
        </button>
      )}
      {t.brk.state === 'final' && onSwapLive && (
        <button type="button" role="menuitem" onClick={() => act(onSwapLive)}>
          <SwapIcon />
          <span>Swap in a live game</span>
        </button>
      )}
      {gameOff(t.brk.state) && t.brk.state !== 'final' && (
        <button type="button" role="menuitem" onClick={() => act(onBack)}>
          <PlayIcon />
          <span>It’s back</span>
        </button>
      )}
      {t.brk.state === 'final' && !t.kept && (
        <button type="button" role="menuitem" onClick={() => act(onKeep)}>
          <EyeIcon />
          <span>Keep watching</span>
        </button>
      )}
      {onPicture && (
        <button type="button" role="menuitem" onClick={() => act(onPicture)}>
          <PictureIcon />
          <span>{`${PICTURE_TEXT.title}: ${pictureLabel(picture)}`}</span>
        </button>
      )}
      {t.source && onResetScorebug && (
        <button type="button" role="menuitem" onClick={() => act(onResetScorebug)}>
          <RefreshIcon />
          <span>Reset scorebug</span>
        </button>
      )}
      {t.source && !t.linear && onToggleCommercials && (
        <button type="button" role="menuitem" onClick={() => act(onToggleCommercials)}>
          <CommercialIcon slashed={t.breaksOff !== true} />
          <span>{t.breaksOff ? 'Turn on commercial detection' : 'Turn off commercial detection'}</span>
        </button>
      )}
      {t.source && t.gameId && !t.linear && onFindAnother && (
        <button type="button" role="menuitem" onClick={() => act(onFindAnother)}>
          <SwapIcon />
          <span>Find another stream</span>
        </button>
      )}
      {showLeave && <div className="rule" role="separator" />}
      {t.source && (
        <button type="button" role="menuitem" className="danger" onClick={() => act(onRemove)}>
          <CloseIcon />
          <span>Remove stream</span>
        </button>
      )}
      {onOpenSources && (
        <button type="button" role="menuitem" onClick={() => act(onOpenSources)}>
          <PlugIcon />
          <span>Sources</span>
        </button>
      )}
    </div>,
    document.body,
  );
}
