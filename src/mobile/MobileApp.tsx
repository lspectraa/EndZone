import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { createBridge, DEFAULT_SETTINGS, type Bridge } from '../bridge';
import { previewParams } from '../bridge/browser';
import { createNativeMedia, type NativeMedia } from '../bridge/mobileNative';
import { AppUpdateBanner } from '../components/AppUpdateBanner';
import { NoGamesOn } from '../components/NoGamesOn';
import { useNoGamesCause } from '../lib/useNoGamesCause';
import { Dialog } from '../components/Dialog';
import { SettingsSection } from '../components/SettingsPanel';
import type { SectionId } from '../components/settings/parts';
import { useConnectQuiet } from '../lib/connectQuiet';
import { busyText } from '../lib/addAtStart';
import { tooEarly } from '../lib/beforeStart';
import { matchup } from '../lib/format';
import { gameOpener } from '../lib/gameOpener';
import { loadPicture, pictureKey, pictureLabel, savePicture, type PictureMode } from '../lib/picture';
import type { Quality } from '../lib/multiview';
import { COMMERCIAL_CHECK_METER, timingMs } from '../lib/settingsControls';
import { webPlayable, type CapturedFrame } from '../players';
import type {
  Command,
  GameView,
  LinearChannel,
  Settings,
  SourcesState,
  TileView,
  UiSnapshot,
} from '../types';
import { favoriteKey, type FavoriteTeam } from '../lib/favorites';
import { channelAddedText, channelKey } from '../lib/channels';
import { useChannelTiles } from '../lib/useChannelTiles';
import { useLinearChannels } from '../lib/useLinearChannels';
import { DAY_LIST_CAP } from '../lib/liveConfig';
import { useAddAtStart } from '../lib/useAddAtStart';
import { useFollowList, type ListFollow } from '../lib/useFollowList';
import { useAppUpdate } from '../updater/useAppUpdate';
import { capacityFor, currentNet, loadPrefs, savePrefs, type MobilePrefs, type NetKind } from './lib/prefs';
import { benchRows } from './lib/bench';
import { swallowRelease } from './lib/swallowRelease';
import {
  batchRoom,
  displayOrder,
  freeScreens,
  handoffTarget,
  isRequired,
  LAYOUT_TEXT,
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
import {
  gameFor,
  playableHere,
  promotionText,
  sessionLine,
  tileName,
  unplayable as whyUnplayable,
  UNPLAYABLE_TEXT,
} from './lib/view';
import { newLivePlace } from './lib/livePlace';
import { TAB_NAME, type Tab } from './lib/nav';
import { NEWS_START, type PhoneNewsFilters } from './lib/news';
import { steadyScene } from './lib/scene';
import { PAGE_SECTION, pageAbove, pageOfSection, settingsPage, type SettingsPage } from './lib/settingsPages';
import { BreakNote, PlayerBar, PlayerSwitches, ScoreCard } from './Player';
import type { TileRole } from './MobileTile';
import { ControlsSheet, ListSheet, PictureSheet, SlabMenu, SwapSheet, type SlabItem } from './overlays';
import { Icon } from './parts';
import { LandscapeRail } from './LandscapeRail';
import { MobileHeadlineFiller } from './MobileHeadlineFiller';
import { clipStrip, type OpenClip } from '../lib/clips';
import { splitCards } from '../lib/stageFill';
import { autoPresence } from '../lib/slots';
import { ClipSheet } from './ClipSheet';
import { FeedStatusSheet, NewsSheet } from './NewsSheet';
import { Home } from './screens/Home';
import { Feeds } from './screens/Feeds';
import { News } from './screens/News';
import {
  AboutPage,
  AlertsPage,
  LookPage,
  MultiviewPage,
  PhonePage,
  SettingsFrame,
  SettingsList,
} from './screens/Settings';
import { Bench, OnScreenRows, type RowActions } from './Bench';
import { PageBackdrop, PageChrome, TopBar } from './chrome';
import { DirectorQueue, Dock, NavBar, ToastLane, Wall, type LaneToast, type WallTile } from './stage';
import { publishNewsArt } from '../lib/newsArtStore';
import { sourcesLine } from '../lib/sourcesText';
import { updatesShown } from '../updater/platform';

type Overlay =
  /** `tile`: the tile menu's Score sync opened it for that tile. */
  | { kind: 'controls'; tile?: number }
  | { kind: 'slab'; tile: number }
  | { kind: 'picture'; tile: number }
  /** Watch a Recommended today list (ez-027). */
  | { kind: 'list' }
  | { kind: 'swap'; tile: number | null; liveOnly: boolean }
  | null;

/** A wall tile's crop and the stream (`pictureKey`) it was read for. */
interface TileCrop {
  key: string;
  mode: PictureMode;
}

/** Before the first snapshot. One value, so nothing that reads the tiles runs again for it. */
const NO_TILES: TileView[] = [];

/**
 * A found stream that goes on screen once the engine shows it, for the game or the channel it was
 * found for.
 */
interface PendingAdd {
  tile: number;
  gameId: string | null;
  /** A channel card's Multiview button (ez-030). Its tile has no game, or the one it carries. */
  channel?: LinearChannel;
  /** The screen it takes (Swap), or null for a free or the weakest screen. */
  replace: number | null;
  /** Add at game start: it takes an empty screen only and never replaces a game. */
  freeOnly?: boolean;
  /** The followed list (ez-027): another of its games is leaving the screen this one takes. */
  waits?: boolean;
  /** Watch on a game with no stream (ez-033): it plays full screen as soon as it is up. */
  play?: boolean;
  /** Engine time the stream was found. */
  at: number;
}

/** Why "Add to multiview" takes no more games: each would replace an earlier pick (2026-12-12 E3). */
function fitText(room: number): string {
  if (room === 0) return 'No screen is free · the program, the game you hear and pins stay on';
  return room === 1 ? 'Only 1 game fits on screen' : `Only ${room} games fit on screen`;
}

/** The phone draws this tile's picture, so the Picture menu can scale it. */
function hasPicture(t: TileView): boolean {
  const k = t.source?.kind;
  return (
    k?.kind === 'demo' ||
    k?.kind === 'video_embed' ||
    ((k?.kind === 'stream_url' || k?.kind === 'tuner') && webPlayable(k.url))
  );
}

const TABS: Tab[] = ['home', 'multiview', 'news'];
const PROMO_TOAST_MS = 8_000;
/** How long a found stream may take to come up before its add lapses (2026-12-12 E4). */
const PENDING_ADD_MS = 10_000;
const INFO_TOAST_MS = 3_500;
const DOUBLE_TAP_MS = 350;
/** How far apart the two presses of a double tap may be. */
const DOUBLE_TAP_PX = 48;
const STAMP_MS = 3_000;
/** How long "Tap the screen for controls" stays, as its fade in mobile.css. */
const HINT_MS = 4_000;

/** Browser-preview switches (`?mobile=1&tab=multiview&player=1…`) for screenshots and dev. */
interface MobilePreview {
  tab: Tab | null;
  /** `settings=1`, or the old `tab=settings`, opens Settings over Live. */
  settings: boolean;
  player: boolean;
  pip: boolean;
  sheet: 'controls' | 'slab' | 'swap' | 'picture' | null;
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
  // The Games and Settings tabs are gone. Old links land on Live, and `tab=settings` opens Settings.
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
    sheet: sheet === 'controls' || sheet === 'slab' || sheet === 'swap' || sheet === 'picture' ? sheet : null,
    page: settingsPage(get('page')),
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
  const connectQuiet = useConnectQuiet();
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
  /** Where the user was on Live, for Back from the player. Its own tab starts it at the top again. */
  const livePlace = useRef(newLivePlace());
  const [liveVisit, setLiveVisit] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(preview.settings);
  const [player, setPlayer] = useState(preview.player);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [page, setPage] = useState<SettingsPage | null>(preview.page);
  const [quality, setQuality] = useState<Quality>('auto');
  const [infos, setInfos] = useState<LaneToast[]>([]);
  const [promoId, setPromoId] = useState<number | null>(null);
  const [sources, setSources] = useState<SourcesState | null>(null);
  const sourceCount = sources?.sources.length ?? 0;
  /** Games and channels whose stream is being found. There can be several at once. */
  const [finding, setFinding] = useState<ReadonlySet<string>>(() => new Set());
  const [hint, setHint] = useState(preview.hint);
  const [hintBox, setHintBox] = useState<HintAnchor | null>(null);
  const [feedsOpen, setFeedsOpen] = useState(preview.feeds);
  const [storyId, setStoryId] = useState<string | null>(null);
  /** The clip playing in the sheet (ez-022). */
  const [clip, setClip] = useState<OpenClip | null>(null);
  const [feedStatus, setFeedStatus] = useState(false);
  // As on the desktop, the News filters outlive the page (Feeds, other tabs).
  const [newsFilters, setNewsFilters] = useState<PhoneNewsFilters>(NEWS_START);
  const [docHidden, setDocHidden] = useState(typeof document !== 'undefined' && document.hidden);
  // While a clip plays the game is silent, so two sounds never mix. The mute setting is not
  // touched. In the background the clip is paused, and the game can be heard again.
  const clipSounds = clip != null && !docHidden;
  /** Closed captions on the heard stream, for this session (as the desktop's CC button). */
  const [captions, setCaptions] = useState(false);
  /** Each wall tile's crop, read once when its stream comes on (the desktop rule). */
  const [crops, setCrops] = useState<ReadonlyMap<number, TileCrop>>(() => new Map());
  /** Tiles whose stream is showing the error card. */
  const [broken, setBroken] = useState<Set<number>>(() => new Set());
  /** Broken tiles the user removed. They leave with the next `set_slots` and stay off for the removal window. */
  const [dropped, setDropped] = useState<Set<number>>(() => new Set());
  const brokenRef = useRef(broken);
  brokenRef.current = broken;
  const snapRef = useRef(snap);
  snapRef.current = snap;
  // News thumbnails read team colours, logos and league marks from the snapshot (ez-012).
  useEffect(() => publishNewsArt(snap), [snap]);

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
  /** Read again on the way in and out of Settings › Sources, so its card is up to date at once. */
  const onSources = settingsOpen && page === 'sources';
  useEffect(() => {
    let stop = false;
    const pull = () =>
      void bridge
        .listSources()
        .then((s) => !stop && setSources(s))
        .catch(() => undefined);
    pull();
    const id = window.setInterval(pull, 5000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [bridge, onSources]);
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

  // A tile menu, Picture or Swap whose tile has gone (its game ended, the stream was taken off) has
  // nothing left to show: close it, or it keeps the controls away and takes the next Back.
  const overlayLost =
    snap != null &&
    (overlay?.kind === 'slab' || overlay?.kind === 'picture' || overlay?.kind === 'swap') &&
    overlay.tile != null &&
    !snap.tiles.some((t) => t.index === overlay.tile && (overlay.kind !== 'picture' || hasPicture(t)));
  useEffect(() => {
    if (overlayLost) setOverlay(null);
  }, [overlayLost]);

  // Preview: open a sheet once the tiles are up.
  const sheetDone = useRef(false);
  useEffect(() => {
    if (sheetDone.current || !preview.sheet || order.length === 0) return;
    sheetDone.current = true;
    if (preview.sheet === 'controls') setOverlay({ kind: 'controls' });
    else if (preview.sheet === 'slab') setOverlay({ kind: 'slab', tile: order[1] ?? order[0] ?? 0 });
    else if (preview.sheet === 'picture') setOverlay({ kind: 'picture', tile: order[0] ?? 0 });
    else setOverlay({ kind: 'swap', tile: order[order.length - 1] ?? null, liveOnly: false });
  }, [preview.sheet, order]);

  // ---- native media (Android) ----
  const lt = snap?.tiles.find((t) => t.index === listening);
  const lg = snap ? gameFor(snap, lt) : undefined;
  const onScreen = !!lt && !!shownOrder?.includes(lt.index);
  /**
   * Stop (the notification, or the picture-in-picture window closed) ends the phone's session until
   * the sound is back on. Mute alone keeps it, so the notification can unmute.
   */
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (!settings.masterMuted) setStopped(false);
  }, [settings.masterMuted]);
  const background = prefs.backgroundAudio && !stopped;
  const sessionUp = onScreen && background;
  // A session start or an audio move is our own doing: a focus loss right after it is the WebView.
  useEffect(() => {
    if (sessionUp) focusMemo.current = ownChange(focusMemo.current, performance.now());
  }, [sessionUp, listening]);
  const clipSounded = useRef(clipSounds);
  useEffect(() => {
    if (clipSounded.current === clipSounds) return;
    clipSounded.current = clipSounds;
    focusMemo.current = ownChange(focusMemo.current, performance.now());
  }, [clipSounds]);
  const native = useNativeMedia({
    media,
    session: {
      active: onScreen,
      title: lt ? tileName(lt, lg) : 'EndZone',
      subtitle: lt ? sessionLine(lg, lt) : '',
      muted: settings.masterMuted || !!lt?.brk.muted,
    },
    background,
    pipAllowed: prefs.autoPip,
    // Muted by hand (or by pulling the headphones) during a call: the call's end must not undo it.
    onMute: (m) => {
      focusMemo.current = userMuteChanged(focusMemo.current);
      setMaster({ masterMuted: m });
    },
    onStop: () => {
      focusMemo.current = userMuteChanged(focusMemo.current);
      setStopped(true);
      setMaster({ masterMuted: true });
    },
    onFocus: (state: FocusState) => {
      // A clip starts whenever its video has loaded, and the WebView takes the speaker for it then.
      if (clipSounds) focusMemo.current = ownChange(focusMemo.current, performance.now());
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
  /** Live or News is over the multiview. */
  const onPage = view === 'mv' && tab !== 'multiview';
  /** Settings is a page too, over any tab and over the player. The small window shows only the game. */
  const inSettings = settingsOpen && view !== 'pip';
  const covered = onPage || inSettings;
  const settingsSection = page ? PAGE_SECTION[page] : undefined;
  const closeSettings = useCallback(() => {
    setPage(null);
    setSettingsOpen(false);
  }, []);
  const viewRef = useRef(view);
  viewRef.current = view;
  useBackLayer(overlay != null, () => setOverlay(null), BACK.overlay);
  // Settings itself is a layer of its dialog's.
  useBackLayer(
    settingsOpen && page != null,
    () => setPage((at) => (at ? pageAbove(at) : null)),
    BACK.settingsPage,
  );
  useBackLayer(storyId != null, () => setStoryId(null), BACK.gameSheet);
  useBackLayer(clip != null, () => setClip(null), BACK.gameSheet);
  useEffect(() => {
    if (view === 'pip') setClip(null);
  }, [view]);
  // Only over News: leaving the tab (nav, rail, a story's Watch) drops it.
  const feedsPage = tab === 'news' && feedsOpen;
  const feedStatusShown = feedStatus && tab === 'news' && !feedsOpen;
  useBackLayer(feedStatusShown, () => setFeedStatus(false), BACK.gameSheet);
  useEffect(() => {
    if (tab !== 'news') setFeedStatus(false);
  }, [tab]);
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
      !settingsOpen &&
      // Upright, the player has its controls on its page and the tabs under it (ez-033).
      ((view === 'player' && landscape) || (view === 'mv' && tab === 'multiview')),
    holdOpen: overlay != null,
    // The multiview opens with its controls away; a tap brings them up (Blitz D6).
    startHidden: view === 'mv' && tab === 'multiview',
  });
  const chromeUp = preview.chrome === 'hidden' ? false : autoHide.up;
  const { hide: hideChrome, poke: showChrome } = autoHide;
  const { available: nativeReady, setImmersive } = native;
  // Landscape watching hides the controls; turning back to portrait shows them. Only on that
  // change, so coming into the multiview keeps its controls away until a tap (Blitz D6).
  const wasLandscapeWatch = useRef(landscapeWatch);
  useEffect(() => {
    if (landscapeWatch) hideChrome();
    else if (wasLandscapeWatch.current) showChrome();
    wasLandscapeWatch.current = landscapeWatch;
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
  }, [chromeUp, prefs.hintSeen, view, tab, setPrefs]);
  // Its time runs on its own: saving `hintSeen` above used to cancel it, and the hint stayed. It
  // has done its job once the controls are up.
  useEffect(() => {
    if (!hint || preview.hint) return;
    if (chromeUp) {
      setHint(false);
      return;
    }
    const id = window.setTimeout(() => setHint(false), HINT_MS);
    return () => window.clearTimeout(id);
  }, [hint, chromeUp, preview.hint]);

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
  /** The last tap on a game, where it was, and whether it brought the controls in or sent them away. */
  const lastTap = useRef<{ tile: number; at: number; moved: boolean; x: number; y: number } | null>(null);
  const pressAt = useRef({ x: 0, y: 0 });
  const chromeRef = useRef(false);
  chromeRef.current = chromeUp;
  /** This press already showed or hid the controls, so the tap must not also change the game. */
  const pressHides = useRef(false);
  const onTap = useCallback(
    (tile: number) => {
      const t = performance.now();
      const prev = lastTap.current;
      lastTap.current = { tile, at: t, moved: pressHides.current, ...pressAt.current };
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
  /**
   * Sideways the games make room for the controls (ez-033), so the second press of a double tap finds
   * something else under the finger: another game, or a button that has just come in. It still belongs
   * to the game of the first tap.
   */
  const secondTap = (e: PointerEvent<HTMLElement>) => {
    const first = lastTap.current;
    if (!landscapeWatch || view !== 'mv' || !first?.moved) return;
    if (performance.now() - first.at >= DOUBLE_TAP_MS) return;
    if (Math.hypot(e.clientX - first.x, e.clientY - first.y) > DOUBLE_TAP_PX) return;
    if ((e.target as HTMLElement).closest<HTMLElement>('[data-tile]')?.dataset.tile === String(first.tile))
      return;
    lastTap.current = null;
    e.stopPropagation();
    swallowRelease();
    openPlayer(first.tile);
  };
  const keepWatching = useCallback(
    async (tile: number) => {
      const s = snapRef.current;
      const t = s?.tiles.find((x) => x.index === tile);
      if (!t || t.brk.state !== 'final') return;
      if (!(await send({ type: 'keep_stream', tile }))) return;
      if (t.hadAudio && !s?.directorOn) await send({ type: 'set_audio_tile', tile });
      toast(`Tile ${tile + 1} keeps playing`);
    },
    [send, toast],
  );
  const dropTile = useCallback(
    (tile: number) => {
      setDropped((prev) => {
        if (prev.has(tile)) return prev;
        const next = new Set(prev);
        next.add(tile);
        return next;
      });
      toast(`Tile ${tile + 1} off screen · the next best game fills it`);
    },
    [toast],
  );
  /** Hand the audio (and the program) from `from` to `to`; the core then lets `from` leave. */
  const handOff = useCallback(
    async (from: number, to: number) => {
      const s = snapRef.current;
      if (!s) return false;
      if (s.directorOn) return send({ type: 'feature', tile: to });
      let ok = true;
      if ((s.audioTile ?? s.featured) === from) ok = await send({ type: 'set_audio_tile', tile: to });
      if (ok && s.featured === from) ok = await send({ type: 'feature', tile: to });
      return ok;
    },
    [send],
  );
  /** A screen change waiting for the core to see the hand-off (the next snapshot). */
  const [pendingLeave, setPendingLeave] = useState<{
    tile: number;
    incoming: number | null;
    at: number;
  } | null>(null);
  /**
   * The listening or program tile handing its role over, from the tap until it has left. Only one
   * can: a second would overwrite the first, which then never leaves (2026-12-12 audit E4).
   */
  const leaving = useRef<number | null>(null);
  const leaveBusy = useCallback(() => {
    if (leaving.current == null) return false;
    toast(`Tile ${leaving.current + 1} is still leaving · try again in a moment`);
    return true;
  }, [toast]);
  const followRef = useRef<ListFollow | null>(null);
  const removeFromScreen = useCallback(
    (tile: number) => {
      const s = snapRef.current;
      const leaves = s?.tiles.find((t) => t.index === tile)?.gameId;
      if (leaves) followRef.current?.takeOff(leaves);
      // A stream that won't play can be the program and the audio tile. Listing it unplayable
      // takes it off and the next game fills the screen.
      if (brokenRef.current.has(tile)) {
        dropTile(tile);
        return;
      }
      if (s && isRequired(s.audioTile, s.featured, tile)) {
        if (leaveBusy()) return;
        // The core keeps the listening and program tiles on screen: give the role away first.
        const to = handoffTarget(s.slots, s.tiles, tile);
        if (to == null) {
          dropTile(tile);
          return;
        }
        leaving.current = tile;
        void handOff(tile, to).then((ok) => {
          if (ok) setPendingLeave({ tile, incoming: null, at: s.now });
          else leaving.current = null;
        });
        return;
      }
      void send({ type: 'remove_slot', tile }).then(
        (ok) => ok && toast(`Tile ${tile + 1} off screen · the next best game fills it`),
      );
    },
    [send, toast, dropTile, handOff, leaveBusy],
  );
  /** Swap: the incoming stream takes this screen. A listening or program tile hands its role over. */
  const swapIn = useCallback(
    (outgoing: number | null, incoming: number) => {
      const s = snapRef.current;
      if (outgoing == null) {
        void send({ type: 'add_slot', tile: incoming });
        return;
      }
      if (s && isRequired(s.audioTile, s.featured, outgoing)) {
        if (leaveBusy()) return;
        leaving.current = outgoing;
        void handOff(outgoing, incoming).then((ok) => {
          if (ok) setPendingLeave({ tile: outgoing, incoming, at: s.now });
          else leaving.current = null;
        });
        return;
      }
      void send({ type: 'swap_slot', outgoing, incoming });
    },
    [send, handOff, leaveBusy],
  );
  useEffect(() => {
    if (!pendingLeave || !snap) return;
    const { tile, incoming } = pendingLeave;
    const order = snap.slots?.order ?? [];
    if (isRequired(snap.audioTile, snap.featured, tile)) {
      // The hand-off was refused or overtaken; give up after a few seconds.
      if (snap.now - pendingLeave.at > 5_000) {
        setPendingLeave(null);
        leaving.current = null;
      }
      return;
    }
    setPendingLeave(null);
    leaving.current = null;
    if (!order.includes(tile)) return;
    void (async () => {
      // The new audio tile came on screen by itself (into a free screen or over the weakest
      // one): it trades into this screen first, so the pick lands where the user asked.
      if (incoming != null && order.includes(incoming))
        await send({ type: 'trade_slots', a: tile, b: incoming });
      if (incoming != null && !order.includes(incoming)) {
        await send({ type: 'swap_slot', outgoing: tile, incoming });
        return;
      }
      if (await send({ type: 'remove_slot', tile }))
        toast(`Tile ${tile + 1} off screen · the next best game fills it`);
    })();
  }, [pendingLeave, snap, send, toast]);
  const openSources = useCallback(() => {
    setOverlay(null);
    setSettingsOpen(true);
    setPage('sources');
  }, []);
  const openClipSettings = useCallback(() => {
    setClip(null);
    setSettingsOpen(true);
    setPage('news');
  }, []);
  /** Mute this tile (`clear_audio`), or listen to it; the desktop's Mute/Unmute and audio chip. */
  const toggleAudio = useCallback(
    (tile: number) => {
      const s = snapRef.current;
      if (!s) return;
      if (s.directorOn) {
        toast('The director has the audio · turn it off in Controls to pick');
        return;
      }
      if (s.tiles.some((t) => t.index === tile && t.audible)) void send({ type: 'clear_audio' });
      else listen(tile);
    },
    [send, listen, toast],
  );
  const findAnother = useCallback(
    (tile: number) => {
      toast('Finding another stream');
      void bridge.findAnother(tile).then(
        () => toast('Found another stream'),
        (e: unknown) => toast(e instanceof Error ? e.message : String(e)),
      );
    },
    [bridge, toast],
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
  /** Show one setting's value now. */
  const showSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    settingsRef.current = { ...settingsRef.current, [key]: value };
    setSettings(settingsRef.current);
  }, []);
  /**
   * Save one setting, and show it at once. The reply holds every setting as it was at that save, and
   * the user may have gone on since (the next margin tap, a volume drag that is saved later): only
   * this setting is taken from it, and only while it is still the value that was sent.
   */
  const saveSetting = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K]) => {
      showSetting(key, value);
      void bridge.saveSettings({ [key]: value }).then(
        (saved) => {
          if (settingsRef.current[key] === value) showSetting(key, saved[key]);
        },
        (e: unknown) => toast(e instanceof Error ? e.message : String(e)),
      );
    },
    [bridge, showSetting, toast],
  );
  const setMargin = useCallback((v: number) => saveSetting('directorMargin', v), [saveSetting]);
  const markFinding = useCallback((id: string, on: boolean) => {
    setFinding((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const opener = useMemo(
    () =>
      gameOpener(bridge, (id) => {
        const s = snapRef.current;
        return s ? tooEarly(s.games, id, s.now) : null;
      }),
    [bridge],
  );
  const watchGame = useCallback(
    async (g: GameView, then: (tile: number) => void) => {
      markFinding(g.id, true);
      try {
        const { tile, mapped } = await opener.open(g.id);
        if (!mapped.ok) toast(mapped.message ?? `Could not open ${matchup(g)}`);
        else then(tile);
      } catch (e) {
        toast(e instanceof Error ? e.message : `No stream for ${matchup(g)}`);
      } finally {
        markFinding(g.id, false);
      }
    },
    [opener, toast, markFinding],
  );
  // Found streams go on screen once the engine shows them (several after a batch add). One goes
  // on only while its tile still carries the game it was found for; it lapses after
  // PENDING_ADD_MS, or at once when the phone can't play the stream, so a reused tile never
  // jumps on screen later (2026-12-12 audit E4).
  const [pendingAdds, setPendingAdds] = useState<PendingAdd[]>([]);
  const setPendingAdd = useCallback(
    (tile: number, gameId: string, replace: number | null, freeOnly = false, waits = false) =>
      setPendingAdds((cur) => [
        ...cur,
        { tile, gameId, replace, freeOnly, waits, at: snapRef.current?.now ?? 0 },
      ]),
    [],
  );
  /** The last game Watch was pressed for. An earlier one still being found then only goes on screen. */
  const playWanted = useRef<string | null>(null);
  /** Watch on a game with no stream yet (ez-033): one tap finds it and plays it. */
  const playGame = useCallback(
    (g: GameView) => {
      playWanted.current = g.id;
      void watchGame(g, (tile) =>
        setPendingAdds((cur) => [
          ...cur,
          { tile, gameId: g.id, replace: null, play: true, at: snapRef.current?.now ?? 0 },
        ]),
      );
    },
    [watchGame],
  );
  /** Nothing has been opened over Live since the tap, so a found stream may take the screen. */
  const onLive = useRef(false);
  onLive.current =
    tab === 'home' && view === 'mv' && overlay == null && !settingsOpen && storyId == null && clip == null;
  /** Add at game start (ez-020): empty screens only. A full phone gets a toast. */
  const freeHere = (s: UiSnapshot, placed: ReadonlySet<number>) => freeScreens(s.slots, s.tiles, placed);
  const startAdds = useAddAtStart({
    snap,
    opener,
    free: (s, placed) => (followRef.current ? followRef.current.spare(s, placed) : freeHere(s, placed)),
    toast,
    onAdded: (g, tile) => setPendingAdd(tile, g.id, null, true),
  });
  /** Watch a Recommended today list (ez-027), on the same screens. */
  const follow = useFollowList({
    snap,
    bridge,
    opener,
    favorites: settings.favoriteTeams,
    cap: DAY_LIST_CAP.phone,
    clock: (s) => s.now,
    free: freeHere,
    startAdds,
    toast,
    onAdded: (gameId, tile) => setPendingAdd(tile, gameId, null, true, true),
  });
  followRef.current = follow;
  const { tileOf: channelTileOf, open: openChannel } = useChannelTiles(bridge, snap?.tiles ?? NO_TILES);
  useEffect(() => {
    if (!snap || pendingAdds.length === 0) return;
    const ready: PendingAdd[] = [];
    const waiting: PendingAdd[] = [];
    for (const p of pendingAdds) {
      if (snap.now - p.at > PENDING_ADD_MS) continue;
      const t = snap.tiles.find((x) => x.index === p.tile);
      const ours = t != null && (p.channel ? channelTileOf(p.channel) === p.tile : t.gameId === p.gameId);
      const why = ours && t.source ? whyUnplayable(t) : null;
      if (why) toast(`Tile ${p.tile + 1} can't play here · ${UNPLAYABLE_TEXT[why]}`);
      else if (p.waits && slots && slots.order.length >= slots.capacity && !slots.order.includes(p.tile))
        waiting.push(p);
      else if (ours && slots?.candidates.some((c) => c.tile === p.tile)) ready.push(p);
      else waiting.push(p);
    }
    if (waiting.length === pendingAdds.length) return;
    setPendingAdds(waiting);
    if (!slots || ready.length === 0) return;
    void (async () => {
      let empty = slots.capacity - slots.order.length;
      for (const p of ready) {
        const added = () => p.channel && toast(channelAddedText(p.channel, p.tile));
        if (p.play && playWanted.current === p.gameId) {
          playWanted.current = null;
          if (onLive.current) {
            openPlayer(p.tile);
            continue;
          }
        }
        if (slots.order.includes(p.tile)) {
          added();
          continue;
        }
        // Find was pressed for the same game meanwhile: that request puts it on screen.
        if (p.freeOnly && ready.some((r) => r.tile === p.tile && !r.freeOnly)) continue;
        if (p.freeOnly && empty <= 0) {
          // Another game took the screen while this stream was being found. It waits off screen.
          const g = snap.games.find((x) => x.id === p.gameId);
          if (g) toast(busyText([g]));
          continue;
        }
        if (p.replace == null) empty -= 1;
        const ok = await send(
          p.replace != null
            ? { type: 'swap_slot', outgoing: p.replace, incoming: p.tile }
            : { type: 'add_slot', tile: p.tile },
        );
        if (ok) added();
      }
    })();
  }, [pendingAdds, snap, slots, send, toast, channelTileOf, openPlayer]);
  /** Being found, or found and about to come up: the same to the user, one Finding… button. */
  const looking = useMemo<ReadonlySet<string>>(() => {
    const coming = pendingAdds.flatMap((p) => (p.gameId ? [p.gameId] : []));
    return coming.length > 0 ? new Set([...finding, ...coming]) : finding;
  }, [finding, pendingAdds]);
  /**
   * Live's "N selected → Add to multiview" (the desktop's batch play): one game after another,
   * no more than fit beside the kept tiles, then the first one becomes the program as on the
   * desktop (2026-12-12 audit E3).
   */
  const addMany = useCallback(
    async (games: GameView[]) => {
      const s0 = snapRef.current;
      const room = batchRoom(s0?.slots, s0?.audioTile ?? null, s0?.featured ?? null);
      if (games.length > room) toast(fitText(room));
      let first: number | null = null;
      for (const g of games.slice(0, room)) {
        const s = snapRef.current;
        const t = s?.tiles.find((x) => x.gameId === g.id && x.source);
        if (t) {
          if (s?.slots?.order.includes(t.index) || (await send({ type: 'add_slot', tile: t.index })))
            first ??= t.index;
        } else {
          await watchGame(g, (tile) => {
            setPendingAdd(tile, g.id, null);
            first ??= tile;
          });
        }
      }
      if (first != null) await send({ type: 'feature', tile: first });
      setTab('multiview');
    },
    [send, watchGame, setPendingAdd, toast],
  );
  /** Look a channel's stream up and put it on a tile, then `then` with the tile. */
  const findChannel = useCallback(
    async (ch: LinearChannel, then: (tile: number) => void | Promise<void>) => {
      const id = channelKey(ch);
      markFinding(id, true);
      try {
        await then(await openChannel(ch));
      } catch (e) {
        toast(e instanceof Error ? e.message : `No stream for ${ch.name}`);
      } finally {
        markFinding(id, false);
      }
    },
    [openChannel, toast, markFinding],
  );
  /** A linear channel from a saved add-on; it becomes the program, as on the desktop. */
  const watchChannel = useCallback(
    (ch: LinearChannel) =>
      findChannel(ch, async (tile) => {
        await send({ type: 'feature', tile });
        setTab('multiview');
      }),
    [findChannel, send],
  );
  /**
   * A channel card's Multiview button (ez-030). Off screen it goes on, looked up first if it has no
   * tile; on screen it comes off, the way Remove tile does. Live stays open.
   */
  const toggleChannel = useCallback(
    (ch: LinearChannel) => {
      const s = snapRef.current;
      const at = channelTileOf(ch);
      const tile = s?.tiles.find((t) => t.index === at);
      if (!tile) {
        void findChannel(ch, (found) =>
          // Pressed again before its tile showed up: still one add.
          setPendingAdds((cur) => [
            ...cur.filter((p) => !(p.channel && p.tile === found)),
            { tile: found, gameId: null, channel: ch, replace: null, at: snapRef.current?.now ?? 0 },
          ]),
        );
        return;
      }
      if (s?.slots?.order.includes(tile.index)) {
        removeFromScreen(tile.index);
        return;
      }
      const why = whyUnplayable(tile);
      if (why) toast(`Tile ${tile.index + 1} can't play here · ${UNPLAYABLE_TEXT[why]}`);
      else
        void send({ type: 'add_slot', tile: tile.index }).then(
          (ok) => ok && toast(channelAddedText(ch, tile.index)),
        );
    },
    [channelTileOf, findChannel, removeFromScreen, send, toast],
  );
  /** Star a team on Live (the desktop's rule: at most 40). */
  const toggleTeam = useCallback(
    (team: FavoriteTeam) => {
      const cur = settingsRef.current.favoriteTeams;
      const key = favoriteKey(team.sport, team.id);
      const has = cur.some((t) => favoriteKey(t.sport, t.id) === key);
      if (!has && cur.length >= 40) {
        toast('You can star up to 40 teams');
        return;
      }
      saveSetting(
        'favoriteTeams',
        has ? cur.filter((t) => favoriteKey(t.sport, t.id) !== key) : [...cur, team],
      );
    },
    [saveSetting, toast],
  );
  // Live (and its Channels list) shows only on the Home tab over the wall; off it, in the
  // player, in PiP or in the background nothing pulls the catalog (2026-12-12 audit E5).
  const channels = useLinearChannels(
    bridge,
    settings.savedAddons,
    tab === 'home' && view === 'mv' && !docHidden,
  );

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
  // Under a sheet, a menu or Settings a message can't be seen, so the lane moves on top of it. The
  // Keep message stays underneath: its button must not land where a sheet's own controls are.
  const sheetUp = overlay != null || settingsOpen || storyId != null || clip != null || feedStatusShown;
  const lanePromo = view === 'pip' || sheetUp ? null : promoToast;
  const laneToast = view === 'pip' ? null : (lanePromo ?? info);
  // A message that arrives during a Keep message waits for it; its time runs once it is on screen.
  const infoWaits = lanePromo != null;
  const infoSeen = useRef<string | null>(null);
  useEffect(() => {
    if (!info || (infoWaits && infoSeen.current !== info.id)) return;
    infoSeen.current = info.id;
    const id = window.setTimeout(() => setInfos((xs) => xs.filter((x) => x.id !== info.id)), INFO_TOAST_MS);
    return () => window.clearTimeout(id);
  }, [info, infoWaits]);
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
  // The phone shows the whole picture until the user picks a crop (the desktop fills). As on the
  // desktop tile, a wall tile reads its crop when its stream comes on and keeps it, so a pick on
  // one tile changes only that tile and the next stream opened (2026-12-12 audit E2).
  const wallCrops = new Map<number, TileCrop>();
  for (const i of order) {
    const t = snap.tiles.find((x) => x.index === i);
    if (!t || !hasPicture(t)) continue;
    const key = pictureKey(t.source?.id, t.index);
    const had = crops.get(i);
    wallCrops.set(i, had?.key === key ? had : { key, mode: loadPicture(key, 'fit') });
  }
  if (wallCrops.size !== crops.size || [...wallCrops].some(([i, c]) => crops.get(i) !== c)) {
    setCrops(wallCrops);
  }
  const cropFor = (t: TileView): PictureMode | null =>
    hasPicture(t)
      ? (wallCrops.get(t.index)?.mode ?? loadPicture(pictureKey(t.source?.id, t.index), 'fit'))
      : null;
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
        crop: cropFor(t),
      },
    ];
  });
  const checkMs = timingMs(COMMERCIAL_CHECK_METER, settings.breakCheckMs);
  // The slower of the screen's own rate and the engine's for the tile (its lower-scoring half
  // samples at half rate; ez-006). A faster frame would only be dropped by the engine.
  const sampleMs = (role: TileRole, t: TileView) =>
    docHidden
      ? null
      : Math.max(
          t.sampleMs ?? 0,
          role === 'main' || role === 'pip' ? checkMs : Math.max(checkMs, role === 'hidden' ? 3000 : 2000),
        );
  const slotScores = scoresOf(slots);
  const rowActions: RowActions = {
    onMenu: (tile) => setOverlay({ kind: 'slab', tile }),
    onKeep: (tile) => void keepWatching(tile),
    onSwapLive: (tile) => setOverlay({ kind: 'swap', tile, liveOnly: true }),
    onListen: listen,
  };
  const maxHeight =
    quality !== 'auto' ? Number(quality) : net === 'cellular' && prefs.cellularCap720 ? 720 : null;
  const pt = snap.tiles.find((t) => t.index === playerTile);
  const pg = gameFor(snap, pt);
  /** The break band's former "Listen to" target. Kept so the tile props stay stable. */
  const listenFor = (tile: number) => {
    const t = snap.tiles.find((x) => x.index === tile);
    if (!t?.brk.muted || view !== 'mv') return null;
    const r = [...snap.scores]
      .filter((x) => !x.excluded && x.tile !== tile && x.breakState === 'live' && shown.includes(x.tile))
      .sort((a, b) => b.score - a.score || a.tile - b.tile)[0];
    if (!r) return null;
    const g = gameFor(
      snap,
      snap.tiles.find((x) => x.index === r.tile),
    );
    return { tile: r.tile, label: g ? `${g.away.abbr}–${g.home.abbr}` : `Tile ${r.tile + 1}` };
  };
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
  const clipList = clipStrip({ clips: snap.clips, mode: snap.mode, sources: settings.clipSources });
  /** Upright 1+3 has two headline cells to a row. An odd one is first and as wide as the program. */
  const wideShare = layout === 'one_plus_three' && shares.length % 2 === 1 ? 0 : -1;
  const finalUp = items.some((w) => w.role !== 'hidden' && w.tile.brk.state === 'final');

  const slabTile = overlay?.kind === 'slab' ? snap.tiles.find((t) => t.index === overlay.tile) : undefined;
  const slabItems: SlabItem[] = slabTile ? tileMenu(slabTile) : [];
  const pictureTile =
    overlay?.kind === 'picture' ? snap.tiles.find((t) => t.index === overlay.tile) : undefined;

  /** The long-press menu: the desktop tile menu's actions, under the same conditions. */
  function tileMenu(t: TileView): SlabItem[] {
    const n = t.index + 1;
    const st = t.brk.state;
    const pinned = !!slots?.pins.includes(t.index);
    const later = (next: Overlay) => () => setTimeout(() => setOverlay(next), 0);
    const crop = cropFor(t);
    const items: SlabItem[] = [];
    if (t.audible) {
      items.push({
        id: 'mute',
        label: 'Mute',
        sub: snap!.directorOn
          ? 'The director has the audio · turn it off in Controls'
          : `Silence T${n} · no game is heard`,
        icon: 'muted',
        run: () => toggleAudio(t.index),
        disabled: snap!.directorOn,
      });
    } else {
      const autoMuted = listening === t.index && t.brk.muted && !t.kept;
      items.push({
        id: 'listen',
        label: listening === t.index && !autoMuted ? 'Unmute' : 'Listen',
        sub: autoMuted ? 'Auto-muted · the sound comes back on its own' : `Make T${n} the audio tile`,
        icon: 'speaker',
        run: () => listen(t.index),
        disabled: autoMuted,
      });
    }
    items.push(
      view === 'player'
        ? {
            // Upright the player has the tabs in the place of the dock (ez-033).
            id: 'controls',
            label: 'Controls',
            sub: 'Volume, layout, captions and quality',
            icon: 'sliders',
            run: later({ kind: 'controls' }),
          }
        : {
            id: 'watch',
            label: 'Watch full screen',
            sub: 'Opens the single-game view',
            icon: 'watch',
            run: () => openPlayer(t.index),
          },
      {
        id: 'pin',
        label: pinned ? 'Unpin tile' : 'Pin tile',
        sub: pinned ? 'The director may swap it again' : 'Director won’t take it off',
        icon: 'pin',
        run: () => void send({ type: 'pin_slot', tile: t.index }),
      },
    );
    if (st === 'likely_break')
      items.push({
        id: 'notbreak',
        label: 'Not a break',
        sub: 'It’s play · the check learns from it',
        icon: 'check',
        run: () => void send({ type: 'not_a_break', tile: t.index }),
      });
    if (st === 'final')
      items.push({
        id: 'swaplive',
        label: 'Swap in a live game',
        sub: 'A live game takes this screen',
        icon: 'swap',
        run: later({ kind: 'swap', tile: t.index, liveOnly: true }),
      });
    if (st === 'break' || st === 'halftime' || st === 'intermission' || st === 'delay')
      items.push({
        id: 'back',
        label: 'It’s back',
        sub: 'Play is on · the sound comes back',
        icon: 'play',
        run: () => void send({ type: 'its_back', tile: t.index }),
      });
    if (st === 'final' && !t.kept)
      items.push({
        id: 'keep',
        label: 'Keep watching',
        sub: 'Stops the 5-minute close',
        icon: 'eye',
        run: () => void keepWatching(t.index),
      });
    items.push({
      id: 'swap',
      label: 'Swap game',
      sub: isRequired(snap!.audioTile, snap!.featured, t.index)
        ? 'Trade places, or give its audio to another game'
        : 'Trade places, or pick another game',
      icon: 'swap',
      run: later({ kind: 'swap', tile: t.index, liveOnly: false }),
    });
    if (crop)
      items.push({
        id: 'picture',
        label: 'Picture',
        sub: `${pictureLabel(crop)} · fit, fill, stretch, zoom, 4:3, 16:9`,
        icon: 'crop',
        run: later({ kind: 'picture', tile: t.index }),
      });
    items.push({
      id: 'sync',
      label: 'Score sync',
      sub: `${t.delayMs >= 0 ? '+' : ''}${(t.delayMs / 1000).toFixed(1)} s · T${n} in Controls`,
      icon: 'sync',
      run: later({ kind: 'controls', tile: t.index }),
    });
    if (t.source)
      items.push({
        id: 'scorebug',
        label: 'Reset scorebug',
        sub: 'Find the score box on the picture again',
        icon: 'refresh',
        run: () => void send({ type: 'reset_scorebug', tile: t.index }),
      });
    if (t.source && !t.linear)
      items.push({
        id: 'commercials',
        label: t.breaksOff ? 'Turn on commercial detection' : 'Turn off commercial detection',
        sub: t.breaksOff ? 'Breaks mute this stream again' : 'This stream never mutes for a break',
        icon: 'ad',
        run: () => void send({ type: 'set_commercials', tile: t.index, on: t.breaksOff === true }),
      });
    if (t.source && t.gameId && !t.linear)
      items.push({
        id: 'another',
        label: 'Find another stream',
        sub: 'Look for another stream of this game',
        icon: 'search',
        run: () => findAnother(t.index),
      });
    items.push(
      {
        id: 'remove',
        label: st === 'final' ? 'Close final' : 'Remove tile',
        sub:
          isRequired(snap!.audioTile, snap!.featured, t.index) && !broken.has(t.index)
            ? 'Its audio moves to the next best game'
            : 'The next best game fills the screen',
        icon: 'remove',
        run: () => removeFromScreen(t.index),
        sep: true,
        danger: true,
      },
      { id: 'sources', label: 'Sources', sub: 'Add or fix streams', icon: 'plug', run: openSources },
    );
    return items;
  }

  /** A tab, at the bottom or on the rail: its page opens and what is over it closes. */
  const goTab = (next: Tab) => {
    // Live again, already there: its first view, at the top.
    if (next === 'home' && tab === 'home' && !player && !settingsOpen) {
      livePlace.current = newLivePlace();
      setLiveVisit((n) => n + 1);
    }
    setPlayer(false);
    setTab(next);
    setFeedsOpen(false);
    setStoryId(null);
    setClip(null);
    setSettingsOpen(false);
    setPage(null);
    autoHide.poke();
  };
  const onWall = view === 'mv' && tab === 'multiview';
  /** The player closes to the tab it was opened from. */
  const backTo = TAB_NAME[tab];
  // Upright the tabs stay on every screen, the player too. The multiview's go with its controls.
  const navHidden = landscape || (onWall && !chromeUp);
  const showRail = landscape && (inSettings || (view === 'mv' && (!onWall || chromeUp)));
  /** The upright player has its own buttons under the picture, and the tabs. */
  const hasDock = onWall || (view === 'player' && landscape);
  const dockShown = hasDock && chromeUp && !inSettings;
  /** Sideways with its controls up, the multiview makes room for the rail, the bench and the dock. */
  const framed = landscapeWatch && onWall && chromeUp && !inSettings;
  const bench = onWall && layout !== 'single' ? benchRows(snap) : [];
  const heard =
    lt && shown.includes(lt.index) && (lt.audible || lt.brk.muted)
      ? lt.index === program
        ? 'PGM'
        : `T${lt.index + 1}`
      : 'None';
  /** One of the desktop's Settings sections, on the phone's page for it. */
  const settingsPart = (section: SectionId) => (
    <SettingsSection
      key={section}
      section={section}
      onSection={(id) => setPage(pageOfSection(id))}
      bridge={bridge}
      settings={settings}
      games={snap.games}
      tiles={snap.tiles}
      touch
      onChange={(s) => {
        settingsRef.current = s;
        setSettings(s);
      }}
      onNudgeDelay={(tile, delta_ms) => void send({ type: 'nudge_delay', tile, delta_ms })}
      onFollowPicture={(tile, on) => void send({ type: 'set_delay_follow', tile, on })}
      onManageFeeds={() => {
        closeSettings();
        setStoryId(null);
        // Settings can be open over the player; the News page is under it.
        setPlayer(false);
        setTab('news');
        setFeedsOpen(true);
      }}
      appUpdate={appUpdate}
    />
  );
  /** Behind News, Manage feeds and Settings. Live has its own, which follows the page. */
  const backdrop = settings.dynamicBackground && (
    <PageBackdrop
      scene={steadyScene(snap, tab === 'news' ? newsFilters.sport : 'all')}
      still={native.powerSave}
    />
  );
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
      data-toast={laneToast && !sheetUp ? '1' : undefined}
      data-landscape={landscapeWatch ? '1' : undefined}
      data-rail={showRail ? '1' : undefined}
      data-framed={framed ? '1' : undefined}
      data-bench={bench.length > 0 ? '1' : undefined}
      style={appStyle}
      onPointerDownCapture={secondTap}
    >
      <main
        className="m-stage"
        aria-label={view === 'player' ? 'Player' : 'Multiview'}
        aria-hidden={covered ? true : undefined}
        inert={covered ? true : undefined}
        onPointerDown={(e) => {
          if (view !== 'mv' && view !== 'player') return;
          pressAt.current = { x: e.clientX, y: e.clientY };
          // A button on a game (It's back, Keep watching, Not a break) only does its own job, and so
          // does a press that scrolls the bench. The controls stay as they are: sideways they would
          // slide over it under the finger.
          if ((e.target as HTMLElement).closest('button, a, .m-mvlist, .m-chrome')) {
            if (chromeRef.current) showChrome();
            return;
          }
          // The dock sits outside the stage, so a press here is anywhere but the controls.
          if (chromeRef.current && hideChrome()) pressHides.current = true;
          else {
            // A press on hidden controls only brings them back (useAutoHide's rule); the tap
            // it ends in must not also change the game.
            pressHides.current = !chromeRef.current;
            showChrome();
          }
        }}
      >
        {view === 'player' && !landscape ? (
          <PlayerBar
            t={pt}
            g={pg}
            now={snap.now}
            directorOn={snap.directorOn}
            backTo={backTo}
            onBack={() => setPlayer(false)}
            onMore={(tile) => setOverlay({ kind: 'slab', tile })}
            onPip={native.available && native.pipSupported ? native.enterPip : null}
          />
        ) : onWall && !landscape ? (
          <PageChrome>
            <TopBar>
              {shown.length > 0 && (
                <span className="m-chipn">
                  <span className="sr-only">Layout </span>
                  {layout === 'single' ? 'Single' : LAYOUT_TEXT[layout].replace(/[+×]/, ' $& ')}
                </span>
              )}
              <button
                type="button"
                className="m-ib sq"
                aria-label="Close Multiview"
                onClick={() => setTab('home')}
              >
                <Icon name="close" />
              </button>
            </TopBar>
          </PageChrome>
        ) : null}
        <Wall
          key="wall"
          view={view === 'mv' ? wallView(layout) : view}
          items={items}
          common={{
            landscape,
            listening,
            now: snap.now,
            masterVolume: settings.masterVolume,
            masterMuted: settings.masterMuted || clipSounds,
            sampleMs,
            maxHeight,
            directorOn: snap.directorOn,
            scorebug: prefs.scorebug,
            captions,
            listenTo: listenFor,
            onTap,
            onLongPress: (tile) => setOverlay({ kind: 'slab', tile }),
            onItsBack: (tile) => void send({ type: 'its_back', tile }),
            onKeep: (tile) => void keepWatching(tile),
            onSwapLive: (tile) => setOverlay({ kind: 'swap', tile, liveOnly: true }),
            onRemove: removeFromScreen,
            onNotBreak: (tile) => void send({ type: 'not_a_break', tile }),
            onAudio: toggleAudio,
            onListen: listen,
            onSources: openSources,
            onPicture: (tile) => setOverlay({ kind: 'picture', tile }),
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
              width={i === wideShare ? 330 : layout === 'one_plus_three' ? 160 : 190}
              height={i === wideShare ? 188 : layout === 'one_plus_three' ? 140 : 220}
              controls={dockShown}
              order={(order.length + i) * 10}
              onOpen={setStoryId}
            />
          ))}
        </Wall>
        {onWall && layout !== 'single' && order.length > 0 && (
          <div className="m-mvlist">
            <Bench
              rows={bench}
              now={snap.now}
              onSwapIn={(tile) => swapIn(null, tile)}
              onEdit={() => setOverlay({ kind: 'swap', tile: null, liveOnly: false })}
            />
            <OnScreenRows
              order={order}
              main={items.find((w) => w.role === 'main')?.tile.index ?? null}
              snap={snap}
              slots={slots}
              listening={listening}
              a={rowActions}
            />
          </div>
        )}
        {view !== 'pip' && shown.length === 0 && (
          <NoGamesOn
            variant={landscape ? 'landscape' : 'phone'}
            parked={snap.games.filter((g) => g.status === 'halftime').length}
            firstRun={sourceCount === 0}
            onHome={() => {
              setPlayer(false);
              setTab('home');
            }}
            cause={noGamesCause}
          />
        )}
        {view === 'player' && pt && (
          <div className="m-pinfo">
            <BreakNote t={pt} />
            {pg && <ScoreCard g={pg} t={pt} />}
            <PlayerSwitches
              directorOn={snap.directorOn}
              onDirector={(on) => void send({ type: 'set_director', on })}
              heard={heard}
              muted={settings.masterMuted}
              onMute={toggleMute}
            />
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

      {hint && onWall && !inSettings && !finalUp && overlay?.kind !== 'controls' && (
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
          tab={tab}
          settings={settingsOpen}
          badge={shown.length}
          onTab={goTab}
          onSettings={() => setSettingsOpen(true)}
        />
      )}

      {onPage && (
        <div
          className="m-page"
          key={tab}
          aria-hidden={feedsPage || inSettings ? true : undefined}
          inert={feedsPage || inSettings ? true : undefined}
        >
          {tab === 'home' && (
            <Home
              snap={snap}
              settings={settings}
              shown={shown}
              sourceCount={sourceCount}
              key={liveVisit}
              place={livePlace}
              finding={looking}
              onMultiview={() => setTab('multiview')}
              onSources={() => {
                setSettingsOpen(true);
                setPage('sources');
              }}
              onSettings={() => setSettingsOpen(true)}
              onRetry={() => {
                if (snap?.dataStatus?.kind === 'offline') connectQuiet.dismiss();
                void bridge.retryData().catch(() => undefined);
              }}
              suppressNotice={!!snap?.dataStatus && connectQuiet.hidden(snap.dataStatus.kind)}
              still={native.powerSave}
              onTile={openPlayer}
              onPlay={playGame}
              onSwitchStream={findAnother}
              onAdd={(tile) =>
                void send({ type: 'add_slot', tile }).then((ok) => ok && toast(`Tile ${tile + 1} on screen`))
              }
              onFind={(g) => void watchGame(g, (tile) => setPendingAdd(tile, g.id, null))}
              onOpenNews={setStoryId}
              onAllNews={() => {
                setTab('news');
                setFeedsOpen(false);
              }}
              onPlayClip={(id) => setClip({ clips: snap.clips, id })}
              onClipSettings={openClipSettings}
              bridge={bridge}
              channels={channels}
              slotScores={slotScores}
              onAddMany={(games) => void addMany(games)}
              room={batchRoom(slots, snap.audioTile, snap.featured)}
              onFull={(room) => toast(fitText(room))}
              // As on the desktop: a star before the settings have loaded would replace the saved list.
              onToggleTeam={settingsReady ? toggleTeam : undefined}
              startAdds={startAdds}
              follow={{
                list: follow,
                onWatch: (scope) => {
                  follow.start(scope);
                  setTab('multiview');
                },
                onGoWatch: () => setTab('multiview'),
              }}
              onWatchChannel={(ch) => void watchChannel(ch)}
              channelInGrid={(ch) => shown.includes(channelTileOf(ch) ?? -1)}
              onToggleChannel={toggleChannel}
              onShow={(tile) => {
                if (snap.featured !== tile) void send({ type: 'feature', tile });
                setTab('multiview');
              }}
              onRemoveTile={removeFromScreen}
              onQueuePick={(tile) => {
                void send({ type: 'feature', tile });
                setTab('multiview');
              }}
              onDataSettings={() => {
                setSettingsOpen(true);
                setPage('data');
              }}
            />
          )}
          {tab === 'news' && backdrop}
          {tab === 'news' && (
            <News
              bridge={bridge}
              now={snap.now}
              newsRev={snap.newsRev}
              games={snap.games}
              feeds={settings.newsFeeds}
              favorites={settings.favoriteTeams}
              clips={snap.clips}
              strip={clipList}
              filters={newsFilters}
              onFilters={setNewsFilters}
              onOpen={setStoryId}
              onFeeds={() => setFeedsOpen(true)}
              onFeedStatus={() => setFeedStatus(true)}
              onPlayClip={(id) => setClip({ clips: snap.clips, id })}
              onClipSettings={openClipSettings}
              onFavorites={() => {
                setSettingsOpen(true);
                setPage('fav');
              }}
              onSettings={() => setSettingsOpen(true)}
            />
          )}
        </div>
      )}
      {/* Its own page over News: it opens at its top, and Back finds News where it was. */}
      {onPage && feedsPage && (
        <div
          className="m-page"
          aria-hidden={inSettings ? true : undefined}
          inert={inSettings ? true : undefined}
        >
          {backdrop}
          <Feeds
            bridge={bridge}
            settings={settings}
            now={snap.now}
            newsRev={snap.newsRev}
            clips={clipList !== 'hidden'}
            onChange={setSettings}
            onBack={(list) => {
              setNewsFilters((cur) => ({ ...cur, list }));
              setFeedsOpen(false);
            }}
            onSettings={() => setSettingsOpen(true)}
            onMessage={toast}
          />
        </div>
      )}
      {storyId && (
        <NewsSheet
          id={storyId}
          bridge={bridge}
          games={snap.games}
          now={snap.now}
          onClose={() => setStoryId(null)}
          onWatch={(gameId) => {
            const game = snap.games.find((g) => g.id === gameId);
            if (game) void watchGame(game, (tile) => setPendingAdd(tile, game.id, null));
            setStoryId(null);
          }}
          openNews={(id) =>
            void bridge.openNews(id).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)))
          }
        />
      )}

      {clip && (
        <ClipSheet
          open={clip}
          demo={snap.mode === 'demo'}
          volume={settings.masterVolume}
          muted={settings.masterMuted}
          now={snap.now}
          onSelect={(id) => setClip((cur) => cur && { ...cur, id })}
          onClose={() => setClip(null)}
          onOutside={(url) =>
            void bridge.openExternal(url).then(
              () => setClip(null),
              (e: unknown) => toast(e instanceof Error ? e.message : String(e)),
            )
          }
          onSettings={openClipSettings}
        />
      )}

      {feedStatusShown && (
        <FeedStatusSheet
          bridge={bridge}
          feeds={settings.newsFeeds}
          now={snap.now}
          newsRev={snap.newsRev}
          onClose={() => setFeedStatus(false)}
          onManage={() => {
            setFeedStatus(false);
            setFeedsOpen(true);
          }}
        />
      )}
      <ToastLane toast={laneToast} over={sheetUp} />
      {hasDock && (
        <Dock
          layout={layout}
          onLayout={(next) => setPrefs({ layout: next })}
          back={view === 'player' ? { to: backTo, run: () => setPlayer(false) } : null}
          directorOn={snap.directorOn}
          onDirector={(on) => void send({ type: 'set_director', on })}
          heard={heard}
          volume={settings.masterVolume}
          muted={settings.masterMuted}
          onMute={toggleMute}
          onControls={() => setOverlay({ kind: 'controls' })}
          onUse={showChrome}
          hidden={!dockShown || overlay != null}
        />
      )}
      {view !== 'pip' && <NavBar tab={tab} onTab={goTab} playing={shown.length} hidden={navHidden} />}

      {overlay?.kind === 'controls' && (
        <ControlsSheet
          snap={snap}
          settings={settings}
          listening={listening}
          syncTile={overlay.tile ?? null}
          captions={captions}
          onCaptions={setCaptions}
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
          follow={follow}
          onList={() => setOverlay({ kind: 'list' })}
        />
      )}
      {overlay?.kind === 'list' && (
        <ListSheet
          follow={follow}
          onClose={() => setOverlay(null)}
          onPick={(scope) => {
            setOverlay(null);
            if (scope) follow.start(scope);
            else follow.stop();
          }}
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
      {overlay?.kind === 'picture' && pictureTile && cropFor(pictureTile) && (
        <PictureSheet
          tile={pictureTile}
          game={gameFor(snap, pictureTile)}
          mode={cropFor(pictureTile) ?? 'fit'}
          onClose={() => setOverlay(null)}
          onPick={(mode) => {
            const key = pictureKey(pictureTile.source?.id, pictureTile.index);
            savePicture(key, mode);
            setCrops((m) => new Map(m).set(pictureTile.index, { key, mode }));
            setOverlay(null);
            toast(`Tile ${pictureTile.index + 1} picture · ${pictureLabel(mode)}`);
          }}
        />
      )}
      {overlay?.kind === 'swap' && (
        <SwapSheet
          snap={snap}
          tile={overlay.tile}
          shown={shown}
          liveOnly={overlay.liveOnly}
          required={overlay.tile != null && isRequired(snap.audioTile, snap.featured, overlay.tile)}
          onClose={() => setOverlay(null)}
          onPick={(incoming) => {
            setOverlay(null);
            swapIn(overlay.tile, incoming);
          }}
          onTrade={(other) => {
            const a = overlay.tile;
            setOverlay(null);
            if (a == null) return;
            // 1+3 and single draw the program on the big screen, so trading into it features the other.
            if (layout !== 'grid' && (a === program || other === program))
              void send({ type: 'feature', tile: a === program ? other : a });
            else void send({ type: 'trade_slots', a, b: other });
          }}
          onSources={openSources}
          onRemove={
            overlay.tile == null
              ? null
              : () => {
                  const t = overlay.tile;
                  setOverlay(null);
                  if (t != null) removeFromScreen(t);
                }
          }
          onFind={(g) => {
            const replace = overlay.tile;
            setOverlay(null);
            void watchGame(g, (tile) => setPendingAdd(tile, g.id, replace));
          }}
        />
      )}

      {inSettings && (
        <Dialog
          surface="m-page m-setpage"
          labelledBy="m-set-t"
          scrim={false}
          modal={false}
          initialFocus="h1"
          backLayer={BACK.settings}
          onClose={closeSettings}
        >
          {backdrop}
          <SettingsFrame page={page} onPage={setPage} onClose={closeSettings}>
            {page == null && (
              <SettingsList
                sources={sources ? sourcesLine(sources) : 'Loading your sources…'}
                notes={{
                  about: `v${appUpdate.currentVersion}${updatesShown() ? ', updates' : ''}`,
                  ...(native.available
                    ? { alerts: `Playback ${native.notifications === 'granted' ? 'allowed' : 'not allowed'}` }
                    : {}),
                }}
                scorebug={prefs.scorebug}
                onScorebug={(scorebug) => setPrefs({ scorebug })}
                onOpen={setPage}
              />
            )}
            {page === 'look' && (
              <LookPage settings={settings} onDynamic={(on) => saveSetting('dynamicBackground', on)} />
            )}
            {page === 'director' && (
              <MultiviewPage
                settings={settings}
                slots={slots}
                directorOn={snap.directorOn}
                layout={prefs.layout}
                onLayout={(l) => setPrefs({ layout: l })}
                onMargin={setMargin}
                onDirector={(on) => void send({ type: 'set_director', on })}
                onMore={() => setPage('dir')}
              />
            )}
            {page === 'phone' && (
              <PhonePage
                prefs={prefs}
                settings={settings}
                native={native}
                net={net}
                onPrefs={setPrefs}
                onNewsImages={(newsImagesOnMetered) =>
                  void bridge.saveSettings({ newsImagesOnMetered }).then(
                    (saved) => showSetting('newsImagesOnMetered', saved.newsImagesOnMetered),
                    (e: unknown) => toast(e instanceof Error ? e.message : String(e)),
                  )
                }
                onVolume={setVolume}
                onMute={toggleMute}
              />
            )}
            {page === 'alerts' && <AlertsPage native={native} background={prefs.backgroundAudio} />}
            {page === 'about' && (
              <AboutPage version={appUpdate.currentVersion}>
                {updatesShown() ? settingsPart('upd') : null}
              </AboutPage>
            )}
            {settingsSection && settingsPart(settingsSection)}
          </SettingsFrame>
        </Dialog>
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
