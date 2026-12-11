import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createBridge, DEFAULT_SETTINGS, type Bridge } from '../bridge';
import { previewParams } from '../bridge/browser';
import { createNativeMedia, type NativeMedia } from '../bridge/mobileNative';
import { AppUpdateBanner } from '../components/AppUpdateBanner';
import { NoGamesOn } from '../components/NoGamesOn';
import { useNoGamesCause } from '../lib/useNoGamesCause';
import { Dialog } from '../components/Dialog';
import { SettingsPanel } from '../components/SettingsPanel';
import type { SectionId } from '../components/settings/parts';
import { matchup } from '../lib/format';
import type { Quality } from '../lib/multiview';
import { COMMERCIAL_CHECK_METER, timingMs } from '../lib/settingsControls';
import type { CapturedFrame } from '../players';
import type { Command, GameView, Settings, UiSnapshot } from '../types';
import { useAppUpdate } from '../updater/useAppUpdate';
import { capacityFor, currentNet, loadPrefs, savePrefs, type MobilePrefs, type NetKind } from './lib/prefs';
import {
  displayOrder,
  guardOf,
  layoutChoice,
  resolveLayout,
  type LayoutChoice,
  setSlots,
  slotScores as scoresOf,
  unplayableTiles,
  wallView,
} from './lib/tileSlots';
import { useAutoHide } from './lib/useAutoHide';
import { hintAnchor, type HintAnchor } from './lib/hintAnchor';
import { useLandscape } from './lib/useLandscape';
import { useNativeMedia } from './lib/useNativeMedia';
import { INITIAL_FOCUS, onFocus, ownChange, userMuteChanged, type FocusState } from './lib/focusPolicy';
import { BACK, androidBack, useBackLayer } from '../lib/backStack';
import { gameFor, isCommercial, playableHere, promotionText, sessionLine, tileName } from './lib/view';
import type { TileRole } from './MobileTile';
import { ControlsSheet, SlabMenu, SwapSheet, type SlabItem } from './overlays';
import { Icon } from './parts';
import { LandscapeRail } from './LandscapeRail';
import { MobileHeadlineFiller } from './MobileHeadlineFiller';
import { splitCards } from '../lib/stageFill';
import { autoPresence } from '../lib/slots';
import { NewsSheet } from './NewsSheet';
import { Home } from './screens/Home';
import { Feeds } from './screens/Feeds';
import { News } from './screens/News';
import { DirectorPage, PhonePage, SettingsList, type SettingsPage } from './screens/Settings';
import {
  BenchInfo,
  BreakCard,
  DirectorQueue,
  Dock,
  GridRows,
  NavBar,
  ToastLane,
  Wall,
  type LaneToast,
  type RowActions,
  type Tab,
  type WallTile,
} from './stage';

type Overlay =
  | { kind: 'controls' }
  | { kind: 'slab'; tile: number }
  | { kind: 'swap'; tile: number | null; liveOnly: boolean }
  | null;

const TABS: Tab[] = ['home', 'multiview', 'news'];
const PROMO_TOAST_MS = 8_000;
const INFO_TOAST_MS = 3_500;
const DOUBLE_TAP_MS = 350;
const STAMP_MS = 3_000;

/** Browser-preview switches (`?mobile=1&tab=multiview&player=1…`) for screenshots and dev. */
interface MobilePreview {
  tab: Tab | null;
  /** `settings=1`, or the old `tab=settings`, opens Settings as a sheet on Live. */
  settings: boolean;
  player: boolean;
  pip: boolean;
  sheet: 'controls' | 'slab' | 'swap' | null;
  page: SettingsPage | null;
  layout: LayoutChoice | null;
  chrome: 'hidden' | null;
  hint: boolean;
  /** `tab=feeds` opens Manage feeds on the News tab. */
  feeds: boolean;
}

function mobilePreview(search: string, browser: boolean): MobilePreview {
  const q = new URLSearchParams(search);
  const get = (k: string) => (browser ? q.get(k) : null);
  const tab = get('tab');
  const sheet = get('sheet');
  const page = get('page');
  const PAGES = [
    'data',
    'fav',
    'dir',
    'bb',
    'brk',
    'delay',
    'news',
    'time',
    'upd',
    'director',
    'phone',
    'sources',
  ];
  // The Games and Settings tabs are gone. Old links land on Live, and `tab=settings` opens the sheet.
  const settings = get('settings') === '1' || tab === 'settings';
  const mapped: Tab | null =
    tab === 'multiview'
      ? 'multiview'
      : tab === 'news' || tab === 'feeds'
        ? 'news'
        : tab === 'home' || tab === 'games' || tab === 'settings'
          ? 'home'
          : null;
  return {
    tab: mapped && TABS.includes(mapped) ? mapped : null,
    settings,
    player: get('player') === '1',
    pip: get('pip') === '1',
    sheet: sheet === 'controls' || sheet === 'slab' || sheet === 'swap' ? sheet : null,
    page: page && PAGES.includes(page) ? (page as SettingsPage) : null,
    layout: layoutChoice(get('layout')),
    chrome: get('chrome') === 'hidden' ? 'hidden' : null,
    hint: get('hint') === '1',
    feeds: tab === 'feeds',
  };
}

export function MobileApp({
  bridge: injected,
  media: injectedMedia,
}: {
  bridge?: Bridge;
  media?: NativeMedia;
}) {
  const bridge = useMemo(() => injected ?? createBridge(), [injected]);
  const media = useMemo(() => injectedMedia ?? createNativeMedia(), [injectedMedia]);
  const browser = bridge.kind === 'browser';
  const preview = useMemo(
    () => mobilePreview(typeof location === 'undefined' ? '' : location.search, browser),
    [browser],
  );
  const frozen = useMemo(
    () => browser && typeof location !== 'undefined' && previewParams(location.search).freeze,
    [browser],
  );

  const [snap, setSnap] = useState<UiSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [settingsReady, setSettingsReady] = useState(false);
  // One silent update check 1500 ms after settings load (Texture Manager 2's launch check).
  const appUpdate = useAppUpdate({ ready: settingsReady });
  const [prefs, setPrefsState] = useState<MobilePrefs>(() => {
    const p = loadPrefs();
    return preview.layout ? { ...p, layout: preview.layout } : p;
  });
  const [net, setNet] = useState<NetKind>(() => currentNet());
  const [tab, setTab] = useState<Tab>(preview.tab ?? 'home');
  const [settingsOpen, setSettingsOpen] = useState(preview.settings);
  const [player, setPlayer] = useState(preview.player);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [page, setPage] = useState<SettingsPage | null>(preview.page);
  const [quality, setQuality] = useState<Quality>('auto');
  const [infos, setInfos] = useState<LaneToast[]>([]);
  const [promoId, setPromoId] = useState<number | null>(null);
  const [sourceCount, setSourceCount] = useState(0);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [hint, setHint] = useState(preview.hint);
  const [hintBox, setHintBox] = useState<HintAnchor | null>(null);
  const [feedsOpen, setFeedsOpen] = useState(preview.feeds);
  const [storyId, setStoryId] = useState<string | null>(null);
  const [docHidden, setDocHidden] = useState(typeof document !== 'undefined' && document.hidden);
  /** Tiles whose stream is showing the error card. */
  const [broken, setBroken] = useState<Set<number>>(() => new Set());
  /** Broken tiles the user removed. They leave with the next `set_slots` and stay off for the removal window. */
  const [dropped, setDropped] = useState<Set<number>>(() => new Set());
  const brokenRef = useRef(broken);
  brokenRef.current = broken;
  const snapRef = useRef(snap);
  snapRef.current = snap;

  // ---- data ----
  useEffect(() => bridge.subscribe(setSnap), [bridge]);
  const toastSeq = useRef(0);
  const toast = useCallback((text: string) => {
    toastSeq.current += 1;
    const id = `i${toastSeq.current}`;
    setInfos((xs) => [...xs, { id, text, kind: 'info' as const }].slice(-3));
  }, []);
  useEffect(() => {
    void bridge
      .getSettings()
      .then((s) => {
        settingsRef.current = s;
        setSettings(s);
        setSettingsReady(true);
      })
      .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
  }, [bridge, toast]);
  useEffect(() => {
    let stop = false;
    const pull = () =>
      void bridge
        .listSources()
        .then((s) => !stop && setSourceCount(s.sources.length))
        .catch(() => undefined);
    pull();
    const id = window.setInterval(pull, 5000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [bridge]);
  useEffect(() => {
    const c = (navigator as Navigator & { connection?: EventTarget }).connection;
    const on = () => setNet(currentNet());
    c?.addEventListener?.('change', on);
    const vis = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', vis);
    return () => {
      c?.removeEventListener?.('change', on);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  // Engine toasts with information the user asked for (It's back, keep watching…).
  const seenEngineToast = useRef(0);
  useEffect(() => {
    if (!snap) return;
    for (const t of snap.toasts) {
      if (t.id > seenEngineToast.current) {
        seenEngineToast.current = t.id;
        if (t.kind === 'info') toast(t.text);
      }
    }
  }, [snap, toast]);

  const setPrefs = useCallback((patch: Partial<MobilePrefs>) => {
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const send = useCallback(
    async (cmd: Command) => {
      try {
        const r = await bridge.command(cmd);
        if (!r.ok && r.message) toast(r.message);
        return r.ok;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Command failed');
        return false;
      }
    },
    [bridge, toast],
  );

  // ---- master volume (shared with the desktop settings) ----
  const saveTimer = useRef<number | null>(null);
  const setMaster = useCallback(
    (patch: { masterVolume?: number; masterMuted?: boolean }) => {
      const next = { ...settingsRef.current, ...patch };
      settingsRef.current = next;
      setSettings(next);
      if (saveTimer.current != null) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void bridge
          .saveSettings({ masterVolume: next.masterVolume, masterMuted: next.masterMuted })
          .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
      }, 400);
    },
    [bridge, toast],
  );
  useEffect(() => () => void (saveTimer.current != null && window.clearTimeout(saveTimer.current)), []);
  // Audio focus memory (calls, other media apps); see lib/focusPolicy.
  const focusMemo = useRef(INITIAL_FOCUS);
  const toggleMute = useCallback(() => {
    focusMemo.current = userMuteChanged(focusMemo.current);
    setMaster({ masterMuted: !settingsRef.current.masterMuted });
  }, [setMaster]);
  const setVolume = useCallback(
    (v: number) =>
      setMaster({
        masterVolume: v,
        ...(settingsRef.current.masterMuted && v > 0 ? { masterMuted: false } : {}),
      }),
    [setMaster],
  );

  // ---- the 4-tile layer (core director/slots.rs; this UI only shows it and sends commands) ----
  // An explicit Single game plays one stream; the other screens would play hidden (and use
  // mobile data). Auto stays as it is: it only draws one game when one or none is shown.
  const capacity = prefs.layout === 'single' ? 1 : capacityFor(prefs, net);
  const unplayable = useMemo(() => {
    const ids = new Set(snap ? unplayableTiles(snap.tiles, playableHere) : []);
    for (const t of dropped) ids.add(t);
    return [...ids].sort((a, b) => a - b).join(',');
  }, [snap, dropped]);
  const hasSnap = snap != null;
  const slotsOn = snap?.slots != null;
  useEffect(() => {
    if (!hasSnap) return;
    // Idempotent in the core; sent again if a rebuilt engine came up without the layer.
    void send(setSlots(capacity, unplayable ? unplayable.split(',').map(Number) : []));
  }, [hasSnap, slotsOn, capacity, unplayable, send]);
  const slots = snap?.slots ?? null;
  const last = slots?.last ?? null;
  const lastId = last?.id ?? null;
  // Only a promotion the director made just now gets the Keep toast (not one replayed on reload).
  const lastFresh = useRef(false);
  lastFresh.current = !!last && !!snap && last.kind !== 'manual' && snap.now - last.at <= PROMO_TOAST_MS;
  useEffect(() => {
    if (lastId == null || !lastFresh.current) return;
    setPromoId(lastId);
    if (frozen) return;
    const id = window.setTimeout(() => setPromoId((x) => (x === lastId ? null : x)), PROMO_TOAST_MS);
    return () => window.clearTimeout(id);
  }, [lastId, frozen]);

  const program = snap?.featured ?? null;
  const listening = snap ? (snap.audioTile ?? snap.featured) : null;
  const landscape = useLandscape();
  const shownOrder = slots?.order;
  const layout = resolveLayout(prefs.layout, landscape, shownOrder?.length ?? 0);
  useEffect(() => {
    if (!shownOrder) return;
    setDropped((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const t of prev) {
        if (shownOrder.includes(t)) next.add(t);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [shownOrder]);
  const order = useMemo(() => displayOrder(shownOrder ?? [], program, layout), [shownOrder, program, layout]);

  // Preview: open a sheet once the tiles are up.
  const sheetDone = useRef(false);
  useEffect(() => {
    if (sheetDone.current || !preview.sheet || order.length === 0) return;
    sheetDone.current = true;
    if (preview.sheet === 'controls') setOverlay({ kind: 'controls' });
    else if (preview.sheet === 'slab') setOverlay({ kind: 'slab', tile: order[1] ?? order[0] ?? 0 });
    else setOverlay({ kind: 'swap', tile: order[order.length - 1] ?? null, liveOnly: false });
  }, [preview.sheet, order]);

  // ---- native media (Android) ----
  const lt = snap?.tiles.find((t) => t.index === listening);
  const lg = snap ? gameFor(snap, lt) : undefined;
  const onScreen = !!lt && !!shownOrder?.includes(lt.index);
  const sessionUp = onScreen && prefs.backgroundAudio;
  // A session start or an audio move is our own doing: a focus loss right after it is the WebView.
  useEffect(() => {
    if (sessionUp) focusMemo.current = ownChange(focusMemo.current, performance.now());
  }, [sessionUp, listening]);
  const native = useNativeMedia({
    media,
    session: {
      active: onScreen,
      title: lt ? tileName(lt, lg) : 'EndZone',
      subtitle: lt ? sessionLine(lg, lt) : '',
      muted: settings.masterMuted || !!lt?.brk.muted,
    },
    background: prefs.backgroundAudio,
    pipAllowed: prefs.autoPip,
    onMute: (m) => setMaster({ masterMuted: m }),
    onStop: () => setMaster({ masterMuted: true }),
    onFocus: (state: FocusState) => {
      const r = onFocus(state, focusMemo.current, performance.now(), settingsRef.current.masterMuted);
      focusMemo.current = r.memo;
      if (r.action === 'mute') setMaster({ masterMuted: true });
      else if (r.action === 'unmute') setMaster({ masterMuted: false });
      else if (r.action === 'release') void media.command({ type: 'release_focus' });
    },
    forcePip: preview.pip,
  });
  const pip = native.pip;

  // ---- view and chrome ----
  const view: 'mv' | 'player' | 'pip' = pip ? 'pip' : player ? 'player' : 'mv';
  const covered = view === 'mv' && tab !== 'multiview';
  const settingsSection: SectionId | null =
    page === 'sources'
      ? 'src'
      : page && page !== 'director' && page !== 'phone' && page !== 'news'
        ? page
        : null;
  const viewRef = useRef(view);
  viewRef.current = view;
  useBackLayer(overlay != null, () => setOverlay(null), BACK.overlay);
  useBackLayer(settingsOpen && settingsSection != null, () => setPage(null), BACK.settingsSection);
  useBackLayer(
    settingsOpen && (page === 'director' || page === 'phone'),
    () => setPage(null),
    BACK.settingsPage,
  );
  useBackLayer(
    settingsOpen,
    () => {
      setPage(null);
      setSettingsOpen(false);
    },
    BACK.settings,
  );
  useBackLayer(storyId != null, () => setStoryId(null), BACK.gameSheet);
  useBackLayer(feedsOpen, () => setFeedsOpen(false), BACK.feeds);
  useBackLayer(player && view !== 'pip', () => setPlayer(false), BACK.player);
  useBackLayer(tab !== 'home' && view === 'mv', () => setTab('home'), BACK.tab);
  useEffect(() => {
    const w = window as Window & { __endzoneBack?: () => boolean };
    w.__endzoneBack = () => (viewRef.current === 'pip' ? false : androidBack());
    return () => {
      delete w.__endzoneBack;
    };
  }, []);
  // Sideways playback is the games only: no nav, no titles. The system bars hide with it.
  const landscapeWatch = landscape && (view === 'player' || (view === 'mv' && tab === 'multiview'));
  // The pill follows the first wall tile. Re-attach when that tile or the layout changes, not on
  // every snapshot (the observer used to be rebuilt once a second).
  const leadTile = order[0] ?? null;
  useEffect(() => {
    if (!landscape || view !== 'mv' || tab !== 'multiview') {
      setHintBox(null);
      return;
    }
    const read = () => {
      const tile = document.querySelector<HTMLElement>('.m-wall .m-tile[data-pos="0"]');
      if (!tile) return;
      const r = tile.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const next = hintAnchor({ x: r.left, y: r.top, width: r.width, height: r.height });
      setHintBox((cur) =>
        cur && cur.x === next.x && cur.y === next.y && cur.maxW === next.maxW ? cur : next,
      );
    };
    read();
    const tile = document.querySelector('.m-wall .m-tile[data-pos="0"]');
    if (!tile || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(read);
    obs.observe(tile);
    window.addEventListener('resize', read);
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', read);
    };
  }, [landscape, view, tab, leadTile, layout]);
  const autoHide = useAutoHide({
    enabled:
      view !== 'pip' &&
      !frozen &&
      page == null &&
      (view === 'player' || (view === 'mv' && tab === 'multiview')),
    holdOpen: overlay != null,
  });
  const chromeUp = preview.chrome === 'hidden' ? false : autoHide.up;
  const { hide: hideChrome, poke: showChrome } = autoHide;
  const { available: nativeReady, setImmersive } = native;
  useEffect(() => {
    if (landscapeWatch) hideChrome();
    else showChrome();
  }, [landscapeWatch, hideChrome, showChrome]);
  useEffect(() => {
    if (!nativeReady || !landscapeWatch) return;
    setImmersive(true);
    return () => setImmersive(false);
  }, [landscapeWatch, nativeReady, setImmersive]);
  const hintShown = useRef(false);
  useEffect(() => {
    if (chromeUp || prefs.hintSeen || hintShown.current || view !== 'mv' || tab !== 'multiview') return;
    hintShown.current = true;
    setHint(true);
    setPrefs({ hintSeen: true });
    const id = window.setTimeout(() => setHint(false), 4_000);
    return () => window.clearTimeout(id);
  }, [chromeUp, prefs.hintSeen, view, tab, setPrefs]);

  // ---- actions ----
  const listen = useCallback(
    (tile: number) => {
      const s = snapRef.current;
      if (!s) return;
      if (settingsRef.current.masterMuted) setMaster({ masterMuted: false });
      void send(s.directorOn ? { type: 'feature', tile } : { type: 'set_audio_tile', tile });
    },
    [send, setMaster],
  );
  const openPlayer = useCallback(
    (tile: number) => {
      if (snapRef.current?.featured !== tile) void send({ type: 'feature', tile });
      setPlayer(true);
      setOverlay(null);
    },
    [send],
  );
  const lastTap = useRef<{ tile: number; at: number } | null>(null);
  const chromeRef = useRef(false);
  chromeRef.current = chromeUp;
  /** This press already dismissed the volume bar, so the tap must not also change the game. */
  const pressHides = useRef(false);
  const onTap = useCallback(
    (tile: number) => {
      const t = performance.now();
      const prev = lastTap.current;
      lastTap.current = { tile, at: t };
      if (view !== 'mv') {
        pressHides.current = false;
        return;
      }
      if (prev && prev.tile === tile && t - prev.at < DOUBLE_TAP_MS) {
        pressHides.current = false;
        openPlayer(tile);
        return;
      }
      if (pressHides.current) {
        pressHides.current = false;
        return;
      }
      if (autoHide.touch()) return; // the first tap only reveals the controls
      if (snapRef.current?.featured !== tile) void send({ type: 'feature', tile });
    },
    [view, openPlayer, autoHide, send],
  );
  const keepWatching = useCallback(
    async (tile: number) => {
      const s = snapRef.current;
      const t = s?.tiles.find((x) => x.index === tile);
      if (!t || t.brk.state !== 'final') return;
      await send({ type: 'keep_stream', tile });
      if (t.hadAudio && !s?.directorOn) await send({ type: 'set_audio_tile', tile });
      toast(`Tile ${tile + 1} keeps playing`);
    },
    [send, toast],
  );
  const removeFromScreen = useCallback(
    (tile: number) => {
      // A stream that won't play can be the program and the audio tile. Remove is refused
      // then; listing it unplayable takes it off and the next game fills the screen.
      if (brokenRef.current.has(tile)) {
        setDropped((prev) => {
          if (prev.has(tile)) return prev;
          const next = new Set(prev);
          next.add(tile);
          return next;
        });
        toast(`Tile ${tile + 1} off screen · the next best game fills it`);
        return;
      }
      void send({ type: 'remove_slot', tile }).then(
        (ok) => ok && toast(`Tile ${tile + 1} off screen · the next best game fills it`),
      );
    },
    [send, toast],
  );
  const onStreamError = useCallback((tile: number, failed: boolean) => {
    setBroken((prev) => {
      if (prev.has(tile) === failed) return prev;
      const next = new Set(prev);
      if (failed) next.add(tile);
      else next.delete(tile);
      return next;
    });
  }, []);
  const setMargin = useCallback(
    (v: number) => {
      const next = { ...settingsRef.current, directorMargin: v };
      settingsRef.current = next;
      setSettings(next);
      void bridge.saveSettings({ directorMargin: v }).then(
        (saved) => {
          settingsRef.current = saved;
          setSettings(saved);
        },
        (e: unknown) => toast(e instanceof Error ? e.message : String(e)),
      );
    },
    [bridge, toast],
  );
  const watchGame = useCallback(
    async (g: GameView, then: (tile: number) => void) => {
      setPendingId(g.id);
      try {
        const tile = await bridge.watchGame(g.id);
        const mapped = await bridge.command({ type: 'map_tile', tile, game_id: g.id });
        if (!mapped.ok) toast(mapped.message ?? `Could not open ${matchup(g)}`);
        else then(tile);
      } catch (e) {
        toast(e instanceof Error ? e.message : `No stream for ${matchup(g)}`);
      } finally {
        setPendingId(null);
      }
    },
    [bridge, toast],
  );
  // A found stream goes on screen once the engine shows it.
  const [pendingAdd, setPendingAdd] = useState<{ tile: number; replace: number | null } | null>(null);
  useEffect(() => {
    if (!pendingAdd || !slots?.candidates.some((c) => c.tile === pendingAdd.tile)) return;
    setPendingAdd(null);
    if (slots.order.includes(pendingAdd.tile)) return;
    void send(
      pendingAdd.replace != null
        ? { type: 'swap_slot', outgoing: pendingAdd.replace, incoming: pendingAdd.tile }
        : { type: 'add_slot', tile: pendingAdd.tile },
    );
  }, [pendingAdd, slots, send]);

  const onFrame = useCallback(
    (tile: number, frame: CapturedFrame) =>
      bridge
        .command({
          type: 'observe_frame',
          tile,
          width: frame.width,
          height: frame.height,
          gray: frame.gray,
          ocr: frame.ocr ?? null,
        })
        .catch(() => undefined),
    [bridge],
  );
  const onPlaybackFailed = useCallback(
    (tile: number) =>
      bridge.tryMirror(tile).then(
        () => toast('Trying another stream'),
        (e: unknown) => {
          toast(e instanceof Error ? e.message : 'No other stream for this game');
          return Promise.reject(e instanceof Error ? e : new Error('No other stream for this game'));
        },
      ),
    [bridge, toast],
  );
  // ---- toast lane ----
  const promoToast: LaneToast | null =
    promoId != null && last && last.id === promoId && snap
      ? (() => {
          const { text, keep } = promotionText(last, snap);
          return {
            id: `p${last.id}`,
            kind: 'promo' as const,
            text,
            action: keep
              ? {
                  label: keep,
                  run: () => {
                    setPromoId(null);
                    void send({ type: 'keep_slot', id: last.id });
                  },
                }
              : undefined,
          };
        })()
      : null;
  const info = infos[0] ?? null;
  useEffect(() => {
    if (!info) return;
    const id = window.setTimeout(() => setInfos((xs) => xs.filter((x) => x.id !== info.id)), INFO_TOAST_MS);
    return () => window.clearTimeout(id);
  }, [info]);
  const laneToast = view === 'pip' ? null : (promoToast ?? info);
  const noGamesCause = useNoGamesCause(
    snap && shownOrder ? shownOrder.length === 0 : null,
    !!snap?.tiles.some((t) => t.closesAt != null),
  );

  if (!snap) {
    return (
      <div className="m-app" data-theme="floodlight">
        <div className="m-boot" role="status">
          Starting…
        </div>
      </div>
    );
  }

  // ---- wall ----
  const shown = shownOrder ?? [];
  const playerTile = program != null && shown.includes(program) ? program : (order[0] ?? null);
  const pipTile = listening != null && shown.includes(listening) ? listening : playerTile;
  const roleFor = (tile: number, pos: number): TileRole => {
    if (view === 'pip') return tile === pipTile ? 'pip' : 'hidden';
    if (view === 'player') return tile === playerTile ? 'main' : 'hidden';
    if (layout === 'grid') return 'grid';
    if (layout === 'single') return pos === 0 ? 'main' : 'hidden';
    return pos === 0 ? 'main' : 'bench';
  };
  const items: WallTile[] = order.flatMap((i, pos) => {
    const t = snap.tiles.find((x) => x.index === i);
    if (!t) return [];
    return [
      {
        tile: t,
        game: gameFor(snap, t),
        role: roleFor(i, pos),
        position: pos,
        pinned: !!slots?.pins.includes(i),
        promoted: !!last && last.kind !== 'manual' && last.incoming === i && snap.now - last.at < STAMP_MS,
      },
    ];
  });
  const checkMs = timingMs(COMMERCIAL_CHECK_METER, settings.breakCheckMs);
  const sampleMs = (role: TileRole) =>
    docHidden
      ? null
      : role === 'main' || role === 'pip'
        ? checkMs
        : Math.max(checkMs, role === 'hidden' ? 3000 : 2000);
  const slotScores = scoresOf(slots);
  const rowActions: RowActions = {
    onMenu: (tile) => setOverlay({ kind: 'slab', tile }),
    onKeep: (tile) => void keepWatching(tile),
    onSwapLive: (tile) => setOverlay({ kind: 'swap', tile, liveOnly: true }),
    onRemove: removeFromScreen,
    onListen: listen,
  };
  const maxHeight =
    quality !== 'auto' ? Number(quality) : net === 'cellular' && prefs.cellularCap720 ? 720 : null;
  const pt = snap.tiles.find((t) => t.index === playerTile);
  const bestLive = (() => {
    const r = [...snap.scores]
      .filter((x) => !x.excluded && x.tile !== playerTile && x.breakState === 'live')
      .sort((a, b) => b.score - a.score)[0];
    return r ? { tile: r.tile, label: r.matchup } : null;
  })();
  // As on the desktop (plan §2.4): stories fill empty cells only next to a game that is on,
  // never next to commercials alone, and each cell gets its own stories.
  const gameOn = order.some((i) => {
    const t = snap.tiles.find((x) => x.index === i);
    return t != null && autoPresence(t) === 'on';
  });
  const spare =
    view === 'mv' &&
    (layout === 'grid' || layout === 'one_plus_three') &&
    order.length > 0 &&
    order.length < 4 &&
    gameOn &&
    settings.newsFillTiles &&
    snap.news.length > 0
      ? 4 - order.length
      : 0;
  const shares = splitCards(snap.news, spare).filter((share) => share.cards.length > 0);
  const finalUp = items.some((w) => w.role !== 'hidden' && w.tile.brk.state === 'final');

  const slabTile = overlay?.kind === 'slab' ? snap.tiles.find((t) => t.index === overlay.tile) : undefined;
  const slabItems: SlabItem[] = slabTile
    ? [
        {
          id: 'listen',
          label: 'Listen',
          sub: `Make T${slabTile.index + 1} the audio tile`,
          icon: 'speaker',
          run: () => listen(slabTile.index),
          disabled: listening === slabTile.index,
        },
        {
          id: 'watch',
          label: 'Watch full screen',
          sub: 'Opens the single-game view',
          icon: 'watch',
          run: () => openPlayer(slabTile.index),
        },
        {
          id: 'pin',
          label: slots?.pins.includes(slabTile.index) ? 'Unpin tile' : 'Pin tile',
          sub: slots?.pins.includes(slabTile.index)
            ? 'The director may swap it again'
            : 'Director won’t take it off',
          icon: 'pin',
          run: () => void send({ type: 'pin_slot', tile: slabTile.index }),
        },
        {
          id: 'swap',
          label: 'Swap game',
          sub:
            slabTile.index === listening
              ? 'Has the audio · listen to another game first'
              : slabTile.index === program
                ? 'The program stays on screen'
                : 'Pick another game for this screen',
          icon: 'swap',
          run: () => setTimeout(() => setOverlay({ kind: 'swap', tile: slabTile.index, liveOnly: false }), 0),
          disabled: slabTile.index === listening || slabTile.index === program,
        },
        {
          id: 'sync',
          label: 'Score sync',
          sub: `${slabTile.delayMs >= 0 ? '+' : ''}${(slabTile.delayMs / 1000).toFixed(1)} s · in Controls`,
          icon: 'sync',
          run: () => setTimeout(() => setOverlay({ kind: 'controls' }), 0),
        },
        {
          id: 'remove',
          label: 'Remove tile',
          sub: 'The next best game fills the screen',
          icon: 'remove',
          run: () => removeFromScreen(slabTile.index),
          disabled:
            (slabTile.index === listening || slabTile.index === program) && !broken.has(slabTile.index),
        },
      ]
    : [];

  const navHidden = view !== 'mv' || landscape || (tab === 'multiview' && !chromeUp);
  const showRail = landscape && view === 'mv' && tab !== 'multiview';
  const dockShown = (view === 'player' || (view === 'mv' && tab === 'multiview')) && chromeUp;
  const appStyle = {} as CSSProperties;

  return (
    <div
      className="m-app"
      data-theme="floodlight"
      data-view={view}
      data-tab={tab}
      data-covered={covered ? '1' : undefined}
      data-nav={navHidden ? undefined : '1'}
      data-dock={dockShown ? '1' : undefined}
      data-toast={laneToast ? '1' : undefined}
      data-landscape={landscapeWatch ? '1' : undefined}
      data-rail={showRail ? '1' : undefined}
      style={appStyle}
    >
      <main
        className="m-stage"
        aria-label={view === 'player' ? 'Player' : 'Multiview'}
        aria-hidden={covered ? true : undefined}
        inert={covered ? true : undefined}
        onPointerDown={() => {
          if (view !== 'mv' && view !== 'player') return;
          // The volume bar sits outside the stage, so a press here is anywhere but the control.
          if (chromeRef.current && hideChrome()) pressHides.current = true;
          else {
            // A press on hidden controls only brings them back (useAutoHide's rule); the tap
            // it ends in must not also change the game.
            pressHides.current = !chromeRef.current;
            showChrome();
          }
        }}
      >
        {view === 'player' ? (
          <div className="m-tab m-ptab">
            <button
              type="button"
              className="m-ib bare"
              aria-label="Back to multiview"
              onClick={() => setPlayer(false)}
            >
              <Icon name="back" />
            </button>
            <div className="m-ptab-t">
              <h1>{pt ? tileName(pt, gameFor(snap, pt)) : 'Player'}</h1>
              <small>
                {pt ? `Tile ${pt.index + 1}` : ''}
                {pt?.featured ? ' · program' : ''} · director {snap.directorOn ? 'on' : 'off'}
              </small>
            </div>
            {native.available && native.pipSupported && (
              <button
                type="button"
                className="m-ib"
                aria-label="Picture-in-picture"
                onClick={native.enterPip}
              >
                <Icon name="pip" />
              </button>
            )}
          </div>
        ) : null}
        <Wall
          key="wall"
          view={view === 'mv' ? wallView(layout) : view}
          items={items}
          common={{
            listening,
            now: snap.now,
            masterVolume: settings.masterVolume,
            masterMuted: settings.masterMuted,
            sampleMs,
            maxHeight,
            onTap,
            onLongPress: (tile) => setOverlay({ kind: 'slab', tile }),
            onItsBack: (tile) => void send({ type: 'its_back', tile }),
            onKeep: (tile) => void keepWatching(tile),
            onSwapLive: (tile) => setOverlay({ kind: 'swap', tile, liveOnly: true }),
            onRemove: removeFromScreen,
            onFrame,
            onPlaybackFailed,
            onStreamError,
          }}
        >
          {shares.map((share, i) => (
            <MobileHeadlineFiller
              key={`fill-${i}`}
              cards={share.cards}
              offset={share.offset}
              total={snap.news.length}
              now={snap.now}
              width={layout === 'one_plus_three' ? 160 : 190}
              height={layout === 'one_plus_three' ? 140 : 220}
              controls={dockShown}
              order={(order.length + i) * 10}
              onOpen={setStoryId}
            />
          ))}
          {view === 'mv' && layout === 'one_plus_three' && order.length > 1 && (
            <p className="m-benchk kick" style={{ order: 5 } as CSSProperties}>
              Bench
              <span className="hash" aria-hidden="true" />
              <span className="m">{order.length - 1} playing · tap for program</span>
            </p>
          )}
          {view === 'mv' &&
            layout === 'one_plus_three' &&
            order.slice(1).map((i, k) => {
              const t = snap.tiles.find((x) => x.index === i);
              return t ? (
                <BenchInfo
                  key={`b${i}`}
                  t={t}
                  snap={snap}
                  position={k + 1}
                  guard={guardOf(slots, i)}
                  listening={listening === i}
                  a={rowActions}
                />
              ) : null;
            })}
          {view === 'mv' && layout === 'grid' && (
            <GridRows order={order} snap={snap} listening={listening} a={rowActions} />
          )}
        </Wall>
        {view === 'mv' && shown.length === 0 && (
          <NoGamesOn
            variant={landscape ? 'landscape' : 'phone'}
            parked={snap.games.filter((g) => g.status === 'halftime').length}
            firstRun={sourceCount === 0}
            onHome={() => setTab('home')}
            cause={noGamesCause}
          />
        )}
        {view === 'player' && pt && (
          <div className="m-pinfo">
            <BreakCard
              t={pt}
              snap={snap}
              best={bestLive}
              onBack={(tile) => void send({ type: 'its_back', tile })}
              onListen={listen}
            />
            <PlayerHero t={pt} snap={snap} />
            <div className="m-pchips">
              <span className={`m-chip2${snap.directorOn ? ' on' : ''}`}>
                <Icon name="speaker" />
                {snap.directorOn ? 'Audio follows director' : 'Audio: your pick'}
              </span>
              <button
                type="button"
                className={`m-chip2${snap.directorOn ? ' on' : ''}`}
                aria-pressed={snap.directorOn}
                onClick={() => void send({ type: 'set_director', on: !snap.directorOn })}
              >
                <Icon name="director" />
                Director {snap.directorOn ? 'on' : 'off'}
              </button>
            </div>
            <DirectorQueue
              snap={snap}
              rows={snap.scores}
              shown={shown}
              slotScores={slotScores}
              onPick={(tile) => void send({ type: 'feature', tile })}
            />
          </div>
        )}
      </main>

      {hint && view === 'mv' && tab === 'multiview' && !finalUp && overlay?.kind !== 'controls' && (
        <div
          className="m-hintbar"
          role="status"
          data-place={landscape ? 'in-tile' : 'below-wall'}
          data-anchor={landscape ? '0' : undefined}
          style={
            landscape && hintBox
              ? ({
                  ['--hint-x' as string]: `${hintBox.x}px`,
                  ['--hint-y' as string]: `${hintBox.y}px`,
                  ['--hint-w' as string]: `${hintBox.maxW}px`,
                } as CSSProperties)
              : undefined
          }
        >
          Tap the screen for controls
        </div>
      )}
      {showRail && (
        <LandscapeRail
          tab={feedsOpen ? 'feeds' : tab === 'news' ? 'news' : 'home'}
          badge={shown.length}
          onTab={(next) => {
            setFeedsOpen(false);
            setStoryId(null);
            setTab(next);
          }}
        />
      )}

      {covered && (
        <div className="m-page" key={tab}>
          {tab === 'home' && (
            <Home
              snap={snap}
              settings={settings}
              shown={shown}
              sourceCount={sourceCount}
              pendingId={pendingId}
              onWatch={() => playerTile != null && openPlayer(playerTile)}
              onMultiview={() => setTab('multiview')}
              onSources={() => {
                setSettingsOpen(true);
                setPage('sources');
              }}
              onSettings={() => setSettingsOpen(true)}
              onRetry={() => void bridge.retryData().catch(() => undefined)}
              onTile={(tile) => openPlayer(tile)}
              onAdd={(tile) =>
                void send({ type: 'add_slot', tile }).then((ok) => ok && toast(`Tile ${tile + 1} on screen`))
              }
              onFind={(g) => void watchGame(g, (tile) => setPendingAdd({ tile, replace: null }))}
              onOpenNews={setStoryId}
              onAllNews={() => {
                setTab('news');
                setFeedsOpen(false);
              }}
              bridge={bridge}
            />
          )}
          {tab === 'news' && !feedsOpen && (
            <News
              bridge={bridge}
              now={snap.now}
              newsRev={snap.newsRev}
              games={snap.games}
              onOpen={setStoryId}
              onFeeds={() => setFeedsOpen(true)}
            />
          )}
          {tab === 'news' && feedsOpen && (
            <Feeds
              bridge={bridge}
              settings={settings}
              now={snap.now}
              newsRev={snap.newsRev}
              onChange={setSettings}
              onBack={() => setFeedsOpen(false)}
            />
          )}
        </div>
      )}
      {storyId && (
        <NewsSheet
          id={storyId}
          bridge={bridge}
          onClose={() => setStoryId(null)}
          onWatch={(gameId) => {
            const game = snap.games.find((g) => g.id === gameId);
            if (game) void watchGame(game, (tile) => setPendingAdd({ tile, replace: null }));
            setStoryId(null);
          }}
          openNews={(id) => void bridge.openNews(id)}
        />
      )}

      <ToastLane toast={laneToast} />
      {view !== 'pip' && (
        <Dock
          volume={settings.masterVolume}
          muted={settings.masterMuted}
          onMute={toggleMute}
          onVolume={setVolume}
          onControls={() => setOverlay({ kind: 'controls' })}
          hidden={!dockShown || overlay != null}
        />
      )}
      {view === 'mv' && (
        <NavBar
          tab={tab}
          onTab={(t) => {
            setTab(t);
            setFeedsOpen(false);
            setStoryId(null);
            setSettingsOpen(false);
            setPage(null);
            autoHide.poke();
          }}
          playing={shown.length}
          hidden={navHidden}
        />
      )}

      {overlay?.kind === 'controls' && (
        <ControlsSheet
          snap={snap}
          settings={settings}
          listening={listening}
          layout={prefs.layout}
          quality={quality}
          native={native}
          onClose={() => setOverlay(null)}
          onVolume={setVolume}
          onMute={toggleMute}
          onDirector={(on) => void send({ type: 'set_director', on })}
          onNudge={(tile, delta_ms) => void send({ type: 'nudge_delay', tile, delta_ms })}
          onFollow={(tile, on) => void send({ type: 'set_delay_follow', tile, on })}
          onLayout={(l) => setPrefs({ layout: l })}
          onQuality={setQuality}
        />
      )}
      {overlay?.kind === 'slab' && slabTile && (
        <SlabMenu
          tile={slabTile}
          game={gameFor(snap, slabTile)}
          items={slabItems}
          onClose={() => setOverlay(null)}
        />
      )}
      {overlay?.kind === 'swap' && (
        <SwapSheet
          snap={snap}
          tile={overlay.tile}
          shown={shown}
          liveOnly={overlay.liveOnly}
          onClose={() => setOverlay(null)}
          onPick={(incoming) => {
            setOverlay(null);
            void send(
              overlay.tile == null
                ? { type: 'add_slot', tile: incoming }
                : { type: 'swap_slot', outgoing: overlay.tile, incoming },
            );
          }}
          onFind={(g) => {
            const replace = overlay.tile;
            setOverlay(null);
            void watchGame(g, (tile) => setPendingAdd({ tile, replace }));
          }}
        />
      )}

      {settingsOpen && !settingsSection && (
        <Dialog
          surface="m-setsheet"
          labelledBy="m-set-t"
          onClose={() => {
            if (page === 'director' || page === 'phone') setPage(null);
            else {
              setPage(null);
              setSettingsOpen(false);
            }
          }}
        >
          <div className="m-setsheet-bar">
            <button
              type="button"
              className="m-ib"
              aria-label="Close settings"
              onClick={() => {
                setPage(null);
                setSettingsOpen(false);
              }}
            >
              <Icon name="close" />
            </button>
          </div>
          {page !== 'director' && page !== 'phone' && (
            <SettingsList
              settings={settings}
              prefs={prefs}
              sourceCount={sourceCount}
              appVersion={appUpdate.currentVersion}
              onOpen={(p) => {
                if (p === 'news') {
                  setSettingsOpen(false);
                  setPage(null);
                  setTab('news');
                  setFeedsOpen(true);
                  return;
                }
                setPage(p);
              }}
            />
          )}
          {page === 'director' && (
            <>
              <h2 id="m-set-t" className="sr-only">
                Settings
              </h2>
              <DirectorPage
                settings={settings}
                slots={slots}
                directorOn={snap.directorOn}
                onMargin={setMargin}
                onDirector={(on) => void send({ type: 'set_director', on })}
                onMore={() => setPage('dir')}
                onBack={() => setPage(null)}
              />
            </>
          )}
          {page === 'phone' && (
            <>
              <h2 id="m-set-t" className="sr-only">
                Settings
              </h2>
              <PhonePage
                prefs={prefs}
                settings={settings}
                native={native}
                net={net}
                onPrefs={setPrefs}
                onVolume={setVolume}
                onMute={toggleMute}
                onBack={() => setPage(null)}
              />
            </>
          )}
        </Dialog>
      )}

      {settingsOpen && settingsSection && (
        <SettingsPanel
          bridge={bridge}
          settings={settings}
          games={snap.games}
          tiles={snap.tiles}
          initialTab={settingsSection}
          closeLabel="Settings"
          onChange={(s) => {
            settingsRef.current = s;
            setSettings(s);
          }}
          onClose={() => {
            setPage(null);
            void bridge
              .listSources()
              .then((st) => setSourceCount(st.sources.length))
              .catch(() => undefined);
          }}
          onNudgeDelay={(tile, delta_ms) => void send({ type: 'nudge_delay', tile, delta_ms })}
          onFollowPicture={(tile, on) => void send({ type: 'set_delay_follow', tile, on })}
          appUpdate={appUpdate}
        />
      )}
      {appUpdate.bannerVisible && appUpdate.availableUpdate && (
        <AppUpdateBanner
          update={appUpdate.availableUpdate}
          onDismiss={appUpdate.dismissBanner}
          variant="mobile"
        />
      )}
    </div>
  );
}

/** Player score hero: logos, names, scores, clock and down, win probability. */
function PlayerHero({ t, snap }: { t: { index: number; gameId: string | null }; snap: UiSnapshot }) {
  const g = snap.games.find((x) => x.id === t.gameId);
  if (!g) return null;
  const tile = snap.tiles.find((x) => x.index === t.index);
  const hide = g.status === 'scheduled' || !!g.scorePending;
  const wp = g.homeWp != null ? Math.round((1 - g.homeWp) * 100) : null;
  return (
    <section className="m-phero" aria-label={`${matchup(g)} score`}>
      <div className="side">
        <b>{g.away.abbr}</b>
        <small>{g.away.shortName ?? g.away.name}</small>
        <span className="big">{hide ? '–' : g.awayScore}</span>
      </div>
      <div className="mid">
        <span className="clk">{tile && isCommercial(tile) ? 'Break' : g.clockLabel}</span>
        {g.situationLabel && !g.scorePending && <span className="dd">{g.situationLabel}</span>}
      </div>
      <div className="side r">
        <b>{g.home.abbr}</b>
        <small>{g.home.shortName ?? g.home.name}</small>
        <span className="big">{hide ? '–' : g.homeScore}</span>
      </div>
      {wp != null && (
        <div
          className="m-wp"
          aria-label={`Win probability ${g.away.abbr} ${wp}%, ${g.home.abbr} ${100 - wp}%`}
        >
          <span>
            {g.away.abbr} {wp}%
          </span>
          <i>
            <b style={{ width: `${wp}%` }} />
          </i>
          <span>
            {100 - wp}% {g.home.abbr}
          </span>
        </div>
      )}
    </section>
  );
}
