import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { DEFAULT_SETTINGS, type Bridge } from '../bridge';
import { previewParams } from '../bridge/preview';
import { createNativeMedia, type NativeMedia } from '../bridge/mobileNative';
import { AppUpdateBanner } from '../components/AppUpdateBanner';
import { useNoGamesCause } from '../lib/useNoGamesCause';
import { Dialog } from '../components/Dialog';
import { SettingsSection } from '../components/SettingsPanel';
import type { SectionId } from '../components/settings/parts';
import { useCardsBatterySaver } from '../lib/cards';
import { useConnectQuiet } from '../lib/connectQuiet';
import { busyText } from '../lib/addAtStart';
import { tooEarly } from '../lib/beforeStart';
import { matchup } from '../lib/format';
import { loadSettings } from '../lib/loadSettings';
import { canShow, MOMENTS_TEXT, NO_MOMENTS } from '../lib/moments';
import type { MomentActions } from '../components/moments/MomentList';
import { gameOpener } from '../lib/gameOpener';
import { replaceFrozenOnMobile } from '../lib/freezeReplace';
import { pickFreezeReplacement } from '../lib/freezeSwitch';
import { useKeepAwake } from '../lib/keepAwake';
import { countSources } from '../lib/countSources';
import {
  PICTURE_TEXT,
  defaultPicture,
  loadPicture,
  ownPicture,
  pictureKey,
  pictureLabel,
  saveDefaultPicture,
  savePicture,
  usePictures,
  type PictureMode,
} from '../lib/picture';
import type { Quality } from '../lib/multiview';
import { COMMERCIAL_CHECK_METER, timingMs } from '../lib/settingsControls';
import { steady } from '../lib/steady';
import { useSame, useSameList, useStable } from '../lib/useStable';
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
import type { ListScope } from '../lib/followList';
import { useAppUpdate } from '../updater/useAppUpdate';
import { capacityFor, currentNet, loadPrefs, savePrefs, type MobilePrefs, type NetKind } from './lib/prefs';
import { useBoardSnap } from './lib/boardSnap';
import { swallowRelease } from './lib/swallowRelease';
import {
  autoShown,
  batchRoom,
  displayOrder,
  freeScreens,
  handoffTarget,
  isRequired,
  layoutChoice,
  layoutTiles,
  phoneAutoStyle,
  pinnedGameHoldsLayout,
  resolveLayout,
  type LayoutChoice,
  type Orientation,
  setSlots,
  slotScores as scoresOf,
  unplayableTiles,
  wallView,
} from './lib/tileSlots';
import { sampleEveryMs } from './lib/sampling';
import { useAutoHide } from './lib/useAutoHide';
import { hintAnchor, type HintAnchor } from './lib/hintAnchor';
import { useLandscape } from './lib/useLandscape';
import { useRotaryPlace } from './lib/useRotaryPlace';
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
import type { Tab } from './lib/nav';
import { NEWS_START, type PhoneNewsFilters } from './lib/news';
import { steadyScene } from './lib/scene';
import type { SportTab } from '../lib/sportTabs';
import { PAGE_SECTION, pageAbove, pageOfSection, settingsPage, type SettingsPage } from './lib/settingsPages';
import type { TileRole } from './MobileTile';
import { ControlsSheet, ListSheet, PictureSheet, SwapSheet } from './overlays';
import { RotaryMenu, type RotaryItem } from './RotaryMenu';
import { LandscapeRail } from './LandscapeRail';
import { clipStrip, type OpenClip } from '../lib/clips';
import { ClipSheet } from './ClipSheet';
import { PhoneGameSheet } from './GameSheet';
import { MomentsSheet } from './MomentsSheet';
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
import { PageBackdrop } from './chrome';
import { NoGamesOn } from '../components/NoGamesOn';
import { Dock, ErrorLane, NavBar, Wall, type LaneError, type WallTile } from './stage';
import {
  fallbackFailedStream,
  gameFindQuery,
  isTileChanged,
  STREAM_FALLBACK_TEXT,
  tileShown,
} from '../lib/streamFallback';
import { FOUND_LINGER_MS, useTileFinding } from '../lib/streamSearch';
import { publishNewsArt } from '../lib/newsArtStore';
import { sourcesLine } from '../lib/sourcesText';
import { updatesShown } from '../updater/platform';

type Overlay =
  /** `tile`: the tile menu's Score sync opened it for that tile. */
  | { kind: 'controls'; tile?: number }
  /**
   * A tile's rotary menu (ez-072). Each opening has its own `id`. While it is `closing` it is on its way
   * out: Back and the tiles are free again.
   */
  | { kind: 'menu'; tile: number; id: number; closing?: boolean }
  | { kind: 'picture'; tile: number }
  /** Watch a Recommended today list (ez-027). */
  | { kind: 'list' }
  /** Catch me up (ez-056). */
  | { kind: 'moments' }
  | { kind: 'swap'; tile: number | null; liveOnly: boolean }
  | null;

/** The phone shows the whole picture until the user sets a default (the desktop fills). */
const PHONE_PICTURE: PictureMode = 'fit';

/** Before the first snapshot. One value, so nothing that reads the tiles runs again for it. */
const NO_TILES: TileView[] = [];
/** Before the core has the phone's screens. */
const NO_SCREENS: number[] = [];

// A snapshot comes every second and draws this component. These only draw when one of their props is
// new (ez-039).
const LivePage = steady(Home);
const NewsPage = steady(News);
const FeedsPage = steady(Feeds);
const Controls = steady(Dock);
const Tabs = steady(NavBar);
const SideRail = steady(LandscapeRail);

/** Behind News, Manage feeds and Settings. Live has its own, which follows the page. */
const Behind = memo(function Behind({
  snap,
  sport,
  still,
}: {
  snap: UiSnapshot;
  sport: SportTab;
  still: boolean;
}) {
  return <PageBackdrop scene={steadyScene(snap, sport)} still={still} />;
});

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
  /** Watch on a game with no stream (ez-033): it is the program as soon as it is up. */
  play?: boolean;
  /** Engine time the stream was found. */
  at: number;
}

const offText = (name: string) => `${name} off screen · the next best game fills it`;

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

/** How long the Keep button is on a tile the director just put on screen. */
const KEEP_MS = 8_000;
/** How long a found stream may take to come up before its add lapses (2026-12-12 E4). */
const PENDING_ADD_MS = 10_000;
const ERROR_MS = 6_000;
const SOURCES_MS = 5_000;
const DOUBLE_TAP_MS = 350;
/** How far apart the two presses of a double tap may be. */
const DOUBLE_TAP_PX = 48;
const STAMP_MS = 3_000;
/** How long "Tap a game for controls" stays, as its fade in mobile.css. */
const HINT_MS = 4_000;

const TABS: Tab[] = ['home', 'multiview', 'news'];

/** Browser-preview switches (`?mobile=1&tab=multiview…`) for screenshots and dev. */
interface MobilePreview {
  tab: Tab;
  /** `settings=1`, or the old `tab=settings`, opens Settings over Live. */
  settings: boolean;
  pip: boolean;
  /** `saver=1`: as if the phone's battery saver were on. */
  saver: boolean;
  sheet: 'controls' | 'slab' | 'swap' | 'picture' | 'moments' | null;
  page: SettingsPage | null;
  layout: string | null;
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
  // The Games and Settings tabs are gone. Old links land on Live, `tab=settings` opens Settings,
  // and `player=1` (the removed single-game player) lands on Multiview.
  const mapped: Tab =
    tab === 'multiview' || get('player') === '1'
      ? 'multiview'
      : tab === 'news' || tab === 'feeds'
        ? 'news'
        : 'home';
  return {
    tab: TABS.includes(mapped) ? mapped : 'home',
    settings: get('settings') === '1' || tab === 'settings',
    pip: get('pip') === '1',
    saver: get('saver') === '1',
    sheet:
      sheet === 'controls' ||
      sheet === 'slab' ||
      sheet === 'swap' ||
      sheet === 'picture' ||
      sheet === 'moments'
        ? sheet
        : null,
    page: settingsPage(get('page')),
    layout: get('layout'),
    chrome: get('chrome') === 'hidden' ? 'hidden' : null,
    hint: get('hint') === '1',
    feeds: tab === 'feeds',
  };
}

export function MobileApp({ bridge, media: injectedMedia }: { bridge: Bridge; media?: NativeMedia }) {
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
    return preview.layout
      ? {
          ...p,
          layouts: {
            portrait: layoutChoice(preview.layout, 'portrait') ?? p.layouts.portrait,
            landscape: layoutChoice(preview.layout, 'landscape') ?? p.layouts.landscape,
          },
        }
      : p;
  });
  const [net, setNet] = useState<NetKind>(() => currentNet());
  const [tab, setTab] = useState<Tab>(preview.tab);
  /** Where the user was on Live, for the way back from News. Its own tab starts at the top again. */
  const livePlace = useRef(newLivePlace());
  const [liveVisit, setLiveVisit] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(preview.settings);
  /** Only the program is drawn, whatever the layout (double tap). It is not saved. */
  const [one, setOne] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const menuSeq = useRef(0);
  const openMenu = useCallback((tile: number) => {
    menuSeq.current += 1;
    setOverlay({ kind: 'menu', tile, id: menuSeq.current });
  }, []);
  /** The tile menu plays its way out first. Anything else is gone at once. */
  const closeOverlay = useCallback(
    () => setOverlay((cur) => (cur?.kind === 'menu' ? { ...cur, closing: true } : null)),
    [],
  );
  /** The game page a row of the Moments timeline opened, over that sheet (ez-056). */
  const [playsOf, setPlaysOf] = useState<GameView | null>(null);
  const [page, setPage] = useState<SettingsPage | null>(preview.page);
  const [quality, setQuality] = useState<Quality>('auto');
  const [errors, setErrors] = useState<LaneError[]>([]);
  /** The last thing that went as asked. The screen shows it; this is for a screen reader. */
  const [said, setSaid] = useState('');
  const [promoId, setPromoId] = useState<number | null>(null);
  const [sources, setSources] = useState<SourcesState | null>(null);
  const [sourceCount, setSourceCount] = useState(0);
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
  /** The default picture, and the streams with one of their own (shared rules with the desktop's tiles). */
  const pictures = usePictures();
  /** Tiles whose stream is showing the error card. */
  const [broken, setBroken] = useState<Set<number>>(() => new Set());
  /** Broken tiles the user removed. They leave with the next `set_slots` and stay off for the removal window. */
  const [dropped, setDropped] = useState<Set<number>>(() => new Set());
  const brokenRef = useRef(broken);
  brokenRef.current = broken;
  const snapRef = useRef(snap);
  snapRef.current = snap;
  /** The multiview's page. Upright it is the games only. */
  const stage = useRef<HTMLElement>(null);
  // News thumbnails read team colours, logos and league marks from the snapshot (ez-012).
  useEffect(() => publishNewsArt(snap), [snap]);

  // ---- data ----
  useEffect(() => bridge.subscribe(setSnap), [bridge]);
  const errorSeq = useRef(0);
  /** It failed, or was refused: on screen, over the bottom bar. Nothing else goes there (ez-040). */
  const fail = useCallback((text: string) => {
    errorSeq.current += 1;
    const id = `e${errorSeq.current}`;
    setErrors((xs) => [...xs, { id, text }].slice(-3));
  }, []);
  /** It worked. Read out, not shown. */
  const say = useCallback((text: string) => setSaid(text), []);
  const tell = useCallback((text: string, failed = false) => (failed ? fail : say)(text), [fail, say]);
  useEffect(
    () =>
      loadSettings(
        bridge,
        (s) => {
          settingsRef.current = s;
          setSettings(s);
          setSettingsReady(true);
        },
        fail,
      ),
    [bridge, fail],
  );
  /** Read again on the way in and out of Settings › Sources, so its card is up to date at once. */
  const onSources = settingsOpen && page === 'sources';
  useEffect(() => {
    let stop = false;
    const pull = () =>
      void countSources(bridge)
        .then((n) => !stop && setSourceCount(n))
        .catch(() => undefined);
    pull();
    const id = window.setInterval(pull, SOURCES_MS);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [bridge, onSources]);
  /**
   * The Settings list says how the sources are doing. The whole list can be hundreds of kilobytes, so it
   * is read again only while that is on screen, and once when their number changes (ez-039).
   */
  const sourcesCard = settingsOpen && page == null;
  useEffect(() => {
    let stop = false;
    const pull = () =>
      void bridge
        .listSources()
        .then((s) => !stop && setSources(s))
        .catch(() => undefined);
    pull();
    const id = sourcesCard ? window.setInterval(pull, SOURCES_MS) : undefined;
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [bridge, sourcesCard, sourceCount]);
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
  // Engine messages: what failed, and what the user asked for (It's back, keep watching…).
  const seenEngineToast = useRef(0);
  useEffect(() => {
    if (!snap) return;
    for (const t of snap.toasts) {
      if (t.id > seenEngineToast.current) {
        seenEngineToast.current = t.id;
        if (t.kind === 'error') fail(t.text);
        else if (t.kind === 'info') say(t.text);
      }
    }
  }, [snap, fail, say]);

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
        if (!r.ok && r.message) fail(r.message);
        return r.ok;
      } catch (e) {
        fail(e instanceof Error ? e.message : 'Command failed');
        return false;
      }
    },
    [bridge, fail],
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
          .catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
      }, 400);
    },
    [bridge, fail],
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
  const capacity = capacityFor(prefs, net);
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
  // Only a promotion the director made just now gets the Keep button (not one replayed on reload).
  const lastFresh = useRef(false);
  lastFresh.current = !!last && !!snap && last.kind !== 'manual' && snap.now - last.at <= KEEP_MS;
  useEffect(() => {
    if (lastId == null || !lastFresh.current) return;
    setPromoId(lastId);
    if (frozen) return;
    const id = window.setTimeout(() => setPromoId((x) => (x === lastId ? null : x)), KEEP_MS);
    return () => window.clearTimeout(id);
  }, [lastId, frozen]);

  const program = snap?.featured ?? null;
  const listening = snap ? (snap.audioTile ?? snap.featured) : null;
  const landscape = useLandscape();
  const slotOrder = slots?.order;
  const orientation: Orientation = landscape ? 'landscape' : 'portrait';
  const autoOn = !one && prefs.layouts[orientation] === 'auto';
  const shownOrder = useMemo(
    () => (slotOrder ? autoShown(slotOrder, snap?.tiles ?? [], autoOn) : undefined),
    [slotOrder, snap?.tiles, autoOn],
  );
  const shownCount = shownOrder?.length ?? 0;
  // With one game left there is nothing to go back to, and the next one added must show.
  if (one && (slotOrder?.length ?? 0) <= 1) setOne(false);
  const layout = resolveLayout(
    one ? 'single' : prefs.layouts[orientation],
    landscape,
    shownCount,
    phoneAutoStyle(snap?.autoStyle, program, shownOrder ?? []),
    pinnedGameHoldsLayout(snap),
  );
  const setLayout = useCallback(
    (held: Orientation, next: LayoutChoice) => {
      setOne(false);
      setPrefs({ layouts: { ...prefs.layouts, [held]: next } });
    },
    [prefs.layouts, setPrefs],
  );
  useEffect(() => {
    if (!slotOrder) return;
    setDropped((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const t of prev) {
        if (slotOrder.includes(t)) next.add(t);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [slotOrder]);
  const wallProgram =
    program != null && (shownOrder ?? []).includes(program) ? program : (shownOrder?.[0] ?? null);
  const order = useMemo(() => {
    const arranged = displayOrder(shownOrder ?? [], wallProgram, layout);
    return arranged.slice(0, layoutTiles(layout));
  }, [shownOrder, wallProgram, layout]);

  // A tile menu, Picture or Swap whose tile has gone (its game ended, the stream was taken off) has
  // nothing left to show: close it, or it keeps the controls away and takes the next Back.
  const overlayLost =
    snap != null &&
    (overlay?.kind === 'menu' || overlay?.kind === 'picture' || overlay?.kind === 'swap') &&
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
    if (preview.sheet === 'controls' || preview.sheet === 'moments') setOverlay({ kind: preview.sheet });
    else if (preview.sheet === 'slab') openMenu(order[1] ?? order[0] ?? 0);
    else if (preview.sheet === 'picture') setOverlay({ kind: 'picture', tile: order[0] ?? 0 });
    else setOverlay({ kind: 'swap', tile: order[order.length - 1] ?? null, liveOnly: false });
  }, [preview.sheet, order, openMenu]);

  // ---- native media (Android) ----
  const lt = snap?.tiles.find((t) => t.index === listening);
  const lg = snap ? gameFor(snap, lt) : undefined;
  const onScreen = !!lt && !!slotOrder?.includes(lt.index);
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
    forceSaver: preview.saver,
  });
  useCardsBatterySaver(native.powerSave);
  const pip = native.pip;

  // ---- view and chrome ----
  const view: 'mv' | 'pip' = pip ? 'pip' : 'mv';
  /** The Multiview tab with a game on screen. */
  const watching = view === 'mv' && tab === 'multiview' && shownCount > 0;
  useKeepAwake({
    enabled: settings.keepAwake,
    visible: (watching || pip) && !native.background,
    tiles: snap?.tiles ?? NO_TILES,
    ready: native.available,
    hold: native.setKeepAwake,
  });
  /** Sideways it is the games only, over the whole screen: no tabs, no Live, and nothing scrolls. */
  const landscapeWatch = landscape && watching;
  /** Live is the game board, on its own tab. */
  const board = view === 'mv' && tab === 'home';
  /** Live or News is over the multiview. */
  const onPage = view === 'mv' && tab !== 'multiview';
  /** Settings is a page too, over any tab. The small window shows only the game. */
  const inSettings = settingsOpen && view !== 'pip';
  const covered = onPage || inSettings;
  const settingsSection = page ? PAGE_SECTION[page] : undefined;
  const closeSettings = useCallback(() => {
    setPage(null);
    setSettingsOpen(false);
  }, []);
  const viewRef = useRef(view);
  viewRef.current = view;
  const menu = overlay?.kind === 'menu' ? overlay : null;
  useBackLayer(overlay != null && !menu?.closing, closeOverlay, BACK.overlay);
  useBackLayer(playsOf != null, () => setPlaysOf(null), BACK.overlay);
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
  useBackLayer(one && watching, () => setOne(false), BACK.oneGame);
  useBackLayer(tab !== 'home' && view === 'mv', () => setTab('home'), BACK.tab);
  useEffect(() => {
    const w = window as Window & { __endzoneBack?: () => boolean };
    w.__endzoneBack = () => (viewRef.current === 'pip' ? false : androidBack());
    return () => {
      delete w.__endzoneBack;
    };
  }, []);
  const place = useRotaryPlace(menu, `${view} ${orientation} ${layout} ${order.join(',')}`);
  /** The tile the menu is for stands over the page, and is back in its place as the menu goes. */
  const risen = useMemo(
    () =>
      menu && place.rise && view === 'mv'
        ? { tile: menu.tile, ...place.rise, ...(menu.closing ? { up: 0 } : {}) }
        : null,
    [menu, place.rise, view],
  );
  // A page that was scrolled down when the phone turned would leave the games above the screen.
  useLayoutEffect(() => {
    if (landscapeWatch && stage.current) stage.current.scrollTop = 0;
  }, [landscapeWatch]);
  // The pill follows the first wall tile while it is up. Re-attach when that tile or the layout
  // changes, not on every snapshot (the observer used to be rebuilt once a second).
  const leadTile = order[0] ?? null;
  useEffect(() => {
    if (!hint || !watching) {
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
    const page = stage.current;
    window.addEventListener('resize', read);
    page?.addEventListener('scroll', read, { passive: true });
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', read);
      page?.removeEventListener('scroll', read);
    };
  }, [hint, landscape, watching, leadTile, layout]);
  const autoHide = useAutoHide({
    enabled: watching && !frozen && !settingsOpen,
    holdOpen: overlay != null,
    // The multiview opens with its controls away; a tap brings them up (Blitz D6).
    startHidden: watching,
  });
  const chromeUp = preview.chrome === 'hidden' ? false : autoHide.up;
  const { hide: hideChrome, poke: showChrome } = autoHide;
  const { available: nativeReady, setImmersive } = native;
  // Turning the phone sideways starts with the games alone.
  useEffect(() => {
    if (landscapeWatch) hideChrome();
  }, [landscapeWatch, hideChrome]);
  useEffect(() => {
    if (!nativeReady || !landscapeWatch) return;
    setImmersive(true);
    return () => setImmersive(false);
  }, [landscapeWatch, nativeReady, setImmersive]);
  const hintShown = useRef(false);
  useEffect(() => {
    if (chromeUp || prefs.hintSeen || hintShown.current || !watching) return;
    hintShown.current = true;
    setHint(true);
    setPrefs({ hintSeen: true });
  }, [chromeUp, prefs.hintSeen, watching, setPrefs]);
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
  /** The Multiview tab, at the games on screen. */
  const showWall = useCallback(() => {
    setTab('multiview');
    if (stage.current) stage.current.scrollTop = 0;
  }, []);
  /** Watch: the game is the program on Multiview. There is no separate player for one stream. */
  const watchTile = useCallback(
    (tile: number) => {
      if (snapRef.current?.featured !== tile) void send({ type: 'feature', tile });
      setOverlay(null);
      setPlaysOf(null);
      showWall();
    },
    [send, showWall],
  );
  /** Only this game, or all of them again: the tile menu. The saved layout stays. */
  const toggleOne = useCallback(
    (tile: number) => {
      if (one) setOne(false);
      else if (layout !== 'single') {
        if (snapRef.current?.featured !== tile) void send({ type: 'feature', tile });
        setOne(true);
      }
    },
    [one, layout, send],
  );
  /**
   * Double tap: make this game the program and give it the audio. The other games stay on
   * screen (ADR-012, docs/adr/ADR-012-android.md).
   */
  const focusGame = useCallback(
    (tile: number) => {
      const s = snapRef.current;
      if (!s) return;
      if (s.featured !== tile) void send({ type: 'feature', tile });
      if (!s.directorOn && (s.audioTile ?? s.featured) !== tile) {
        void send({ type: 'set_audio_tile', tile });
      }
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
        // A third quick tap starts over, or it would undo this one.
        lastTap.current = null;
        focusGame(tile);
        return;
      }
      if (pressHides.current) {
        pressHides.current = false;
        return;
      }
      if (autoHide.touch()) return; // the first tap only reveals the controls
      if (snapRef.current?.featured !== tile) void send({ type: 'feature', tile });
    },
    [view, focusGame, autoHide, hideChrome, send],
  );
  /**
   * Sideways the games make room for the controls (ez-033), so the second press of a double tap finds
   * something else under the finger: another game, or a button that has just come in. It still belongs
   * to the game of the first tap.
   */
  const secondTap = (e: PointerEvent<HTMLElement>) => {
    const first = lastTap.current;
    if (!landscapeWatch || !first?.moved) return;
    if (performance.now() - first.at >= DOUBLE_TAP_MS) return;
    if (Math.hypot(e.clientX - first.x, e.clientY - first.y) > DOUBLE_TAP_PX) return;
    if ((e.target as HTMLElement).closest<HTMLElement>('[data-tile]')?.dataset.tile === String(first.tile))
      return;
    lastTap.current = null;
    e.stopPropagation();
    swallowRelease();
    focusGame(first.tile);
  };
  /** "BOS–LAL", the way messages name what is on a tile: the tiles have no number (ez-040). */
  const nameOf = useCallback((tile: number) => {
    const s = snapRef.current;
    const t = s?.tiles.find((x) => x.index === tile);
    return s && t ? tileName(t, gameFor(s, t)) : `Tile ${tile + 1}`;
  }, []);
  const keepWatching = useCallback(
    async (tile: number) => {
      const s = snapRef.current;
      const t = s?.tiles.find((x) => x.index === tile);
      if (!t || t.brk.state !== 'final') return;
      if (!(await send({ type: 'keep_stream', tile }))) return;
      if (t.hadAudio && !s?.directorOn) await send({ type: 'set_audio_tile', tile });
      say(`${nameOf(tile)} keeps playing`);
    },
    [send, say, nameOf],
  );
  const dropTile = useCallback(
    (tile: number) => {
      setDropped((prev) => {
        if (prev.has(tile)) return prev;
        const next = new Set(prev);
        next.add(tile);
        return next;
      });
      say(offText(nameOf(tile)));
    },
    [say, nameOf],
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
    fail(`${nameOf(leaving.current)} is still leaving · try again in a moment`);
    return true;
  }, [fail, nameOf]);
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
      const name = nameOf(tile);
      void send({ type: 'remove_slot', tile }).then((ok) => ok && say(offText(name)));
    },
    [send, say, nameOf, dropTile, handOff, leaveBusy],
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
      const name = nameOf(tile);
      if (await send({ type: 'remove_slot', tile })) say(offText(name));
    })();
  }, [pendingLeave, snap, send, say, nameOf]);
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
        fail('The director has the audio · turn it off in Controls to pick');
        return;
      }
      if (s.tiles.some((t) => t.index === tile && t.audible)) void send({ type: 'clear_audio' });
      else listen(tile);
    },
    [send, listen, fail],
  );
  const { finding: tilesFinding, during } = useTileFinding();
  const findAnother = useCallback(
    (tile: number) => {
      say('Finding another stream');
      void during(tile, bridge.findAnother(tile), FOUND_LINGER_MS).then(
        () => say('Found another stream'),
        (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
      );
    },
    [bridge, during, fail, say],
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
        (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
      );
    },
    [bridge, showSetting, fail],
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
        if (!mapped.ok) fail(mapped.message ?? `Could not open ${matchup(g)}`);
        else then(tile);
      } catch (e) {
        fail(e instanceof Error ? e.message : `No stream for ${matchup(g)}`);
      } finally {
        markFinding(g.id, false);
      }
    },
    [opener, fail, markFinding],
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
  /** Nothing has been opened over the board since the tap, so a found stream may be the program. */
  const onBoard = useRef(false);
  onBoard.current =
    view === 'mv' &&
    !settingsOpen &&
    storyId == null &&
    clip == null &&
    // Show this game in the Moments timeline is such a tap, on either tab.
    (overlay?.kind === 'moments' || (tab === 'home' && overlay == null));
  /** Add at game start (ez-020): empty screens only. A full phone gets an error. */
  const freeHere = (s: UiSnapshot, placed: ReadonlySet<number>) => freeScreens(s.slots, s.tiles, placed);
  const startAdds = useAddAtStart({
    snap,
    opener,
    free: (s, placed) => (followRef.current ? followRef.current.spare(s, placed) : freeHere(s, placed)),
    toast: tell,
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
    toast: tell,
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
      if (why) fail(`${nameOf(p.tile)} can't play here · ${UNPLAYABLE_TEXT[why]}`);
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
        const added = () => p.channel && say(channelAddedText(p.channel, p.tile));
        if (p.play && playWanted.current === p.gameId) {
          playWanted.current = null;
          if (onBoard.current) {
            watchTile(p.tile);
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
          if (g) fail(busyText([g]));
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
  }, [pendingAdds, snap, slots, send, fail, say, nameOf, channelTileOf, watchTile]);
  /** Being found, or found and about to come up: the same to the user, one Finding… button. */
  const looking = useMemo<ReadonlySet<string>>(() => {
    const coming = pendingAdds.flatMap((p) => (p.gameId ? [p.gameId] : []));
    return coming.length > 0 ? new Set([...finding, ...coming]) : finding;
  }, [finding, pendingAdds]);
  /**
   * The board's "N selected → Add to multiview" (the desktop's batch play): one game after another,
   * no more than fit beside the kept tiles, then the first one becomes the program as on the
   * desktop (2026-12-12 audit E3).
   */
  const addMany = useCallback(
    async (games: GameView[]) => {
      const s0 = snapRef.current;
      const room = batchRoom(s0?.slots, s0?.audioTile ?? null, s0?.featured ?? null);
      if (games.length > room) fail(fitText(room));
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
      showWall();
    },
    [send, watchGame, setPendingAdd, fail, showWall],
  );
  /** Look a channel's stream up and put it on a tile, then `then` with the tile. */
  const findChannel = useCallback(
    async (ch: LinearChannel, then: (tile: number) => void | Promise<void>) => {
      const id = channelKey(ch);
      markFinding(id, true);
      try {
        await then(await openChannel(ch));
      } catch (e) {
        fail(e instanceof Error ? e.message : `No stream for ${ch.name}`);
      } finally {
        markFinding(id, false);
      }
    },
    [openChannel, fail, markFinding],
  );
  /** A linear channel from a saved add-on; it becomes the program, as on the desktop. */
  const watchChannel = useCallback(
    (ch: LinearChannel) =>
      findChannel(ch, async (tile) => {
        await send({ type: 'feature', tile });
        showWall();
      }),
    [findChannel, send, showWall],
  );
  /**
   * A channel card's Multiview button (ez-030). Off screen it goes on, looked up first if it has no
   * tile; on screen it comes off, the way Remove tile does. The page stays where it is.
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
      if (why) fail(`${ch.name} can't play here · ${UNPLAYABLE_TEXT[why]}`);
      else
        void send({ type: 'add_slot', tile: tile.index }).then(
          (ok) => ok && say(channelAddedText(ch, tile.index)),
        );
    },
    [channelTileOf, findChannel, removeFromScreen, send, fail, say],
  );
  /** Star a team on the board (the desktop's rule: at most 40). */
  const toggleTeam = useCallback(
    (team: FavoriteTeam) => {
      const cur = settingsRef.current.favoriteTeams;
      const key = favoriteKey(team.sport, team.id);
      const has = cur.some((t) => favoriteKey(t.sport, t.id) === key);
      if (!has && cur.length >= 40) {
        fail('You can star up to 40 teams');
        return;
      }
      saveSetting(
        'favoriteTeams',
        has ? cur.filter((t) => favoriteKey(t.sport, t.id) !== key) : [...cur, team],
      );
    },
    [saveSetting, fail],
  );
  // The Channels list is on Live. While that is away (Multiview, News, PiP) or the app is in the
  // background nothing pulls the catalog (2026-12-12 audit E5).
  const channels = useLinearChannels(bridge, settings.savedAddons, board && !docHidden);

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
    (tile: number, frozen?: boolean) => {
      const shown = () => tileShown(snapRef.current, tile);
      const gameId = shown()?.gameId;
      const game = snapRef.current?.games.find((g) => g.id === gameId);
      return fallbackFailedStream(bridge, tile, shown, game && gameFindQuery(game)).then(
        () => say(STREAM_FALLBACK_TEXT.switching),
        (e: unknown) => {
          if (!frozen && !isTileChanged(e)) fail(e instanceof Error ? e.message : STREAM_FALLBACK_TEXT.none);
          return Promise.reject(e instanceof Error ? e : new Error(STREAM_FALLBACK_TEXT.none));
        },
      );
    },
    [bridge, fail, say],
  );
  const freezeCool = useRef(new Map<string, number>());
  const freezeBusy = useRef(false);
  const onStreamFrozen = useCallback(
    (tile: number) => {
      if (freezeBusy.current) return;
      const s = snapRef.current;
      if (!s) return;
      const frozen = s.tiles.find((t) => t.index === tile);
      const pick = pickFreezeReplacement(s, {
        frozenTile: tile,
        displayed: s.slots?.order ?? [],
        cooldown: freezeCool.current,
        now: Date.now(),
      });
      if (!pick) return;
      freezeBusy.current = true;
      if (frozen?.gameId) freezeCool.current.set(frozen.gameId, Date.now());
      void (async () => {
        try {
          const ok = await replaceFrozenOnMobile(
            {
              command: (cmd) => send(cmd),
              assignSource: (at, sourceId) => bridge.assignSource(at, sourceId),
              open: (gameId) => opener.open(gameId),
              getSnap: () => {
                const now = snapRef.current;
                if (!now) return null;
                return {
                  featured: now.featured,
                  audioTile: now.audioTile,
                  directorOn: now.directorOn,
                  order: now.slots?.order ?? [],
                };
              },
            },
            {
              frozenTile: tile,
              pick,
              featured: s.featured,
              audioTile: s.audioTile,
              directorOn: s.directorOn,
              order: s.slots?.order ?? [],
            },
          );
          if (!ok) freezeCool.current.set(pick.gameId, Date.now());
        } catch {
          freezeCool.current.set(pick.gameId, Date.now());
        } finally {
          freezeBusy.current = false;
        }
      })();
    },
    [bridge, opener, send],
  );
  // ---- the error lane, and what is only read out ----
  // A promotion is on the tile itself: its stamp, and for a few seconds its Keep button.
  const promo = promoId != null && last && last.id === promoId && snap ? promotionText(last, snap) : null;
  const promoText = promo?.text;
  useEffect(() => {
    if (promoText) say(promoText);
  }, [promoText, say]);
  const keepOut = () => {
    if (!last) return;
    setPromoId(null);
    void send({ type: 'keep_slot', id: last.id });
  };
  // Under a sheet, a menu or Settings an error can't be seen, so the lane moves on top of it.
  const sheetUp =
    overlay != null || playsOf != null || settingsOpen || storyId != null || clip != null || feedStatusShown;
  const error = errors[0] ?? null;
  const laneError = view === 'pip' ? null : error;
  useEffect(() => {
    if (!error) return;
    const id = window.setTimeout(() => setErrors((xs) => xs.filter((x) => x.id !== error.id)), ERROR_MS);
    return () => window.clearTimeout(id);
  }, [error]);
  const emptied = useNoGamesCause(
    snap && shownOrder ? shownOrder.length === 0 : null,
    !!snap?.tiles.some((t) => t.closesAt != null),
  );
  useEffect(() => {
    if (emptied) say(emptied === 'finalClosed' ? 'Final closed. No games on screen.' : 'No games on screen.');
  }, [emptied, say]);

  // ---- what the pages are drawn from ----
  const pageSnap = useBoardSnap(snap);
  const slotScores = useMemo(() => scoresOf(slots), [slots]);
  const channelInGrid = useCallback(
    (ch: LinearChannel) => (slotOrder ?? NO_SCREENS).includes(channelTileOf(ch) ?? -1),
    [slotOrder, channelTileOf],
  );
  const liveFollow = useSame({
    list: follow,
    onWatch: useStable((scope: ListScope) => {
      follow.start(scope);
      showWall();
    }),
    onGoWatch: showWall,
  });
  /** Show this game (ez-056): the program when it has a tile, else once its stream is found. */
  const showMoment = useStable((g: GameView) => {
    const tile = snap?.tiles.find((t) => t.gameId === g.id && t.source);
    if (tile) watchTile(tile.index);
    else playGame(g);
  });
  const momentActions: MomentActions = {
    games: snap?.games ?? [],
    isOpen: (id) => !!snap?.tiles.some((t) => t.gameId === id && t.source),
    isFinding: (id) => looking.has(id),
    show: showMoment,
    openPlays: setPlaysOf,
  };
  /** The game that page is about, as the board has it now. */
  const playsGame = playsOf && (snap?.games.find((g) => g.id === playsOf.id) ?? playsOf);
  const newsWall = useSameList(
    (snap?.tiles ?? NO_TILES).flatMap((t) => (t.source && t.gameId ? [t.gameId] : [])),
  );

  if (!snap || !pageSnap) {
    return (
      <div className="m-app" data-theme="floodlight">
        <div className="m-boot" role="status">
          Starting…
        </div>
      </div>
    );
  }

  // ---- wall ----
  const shown = order;
  const mounted = slotOrder ?? [];
  const pipTile =
    listening != null && shown.includes(listening)
      ? listening
      : program != null && shown.includes(program)
        ? program
        : (order[0] ?? null);
  const roleFor = (tile: number, pos: number): TileRole => {
    if (!shown.includes(tile)) return 'hidden';
    if (view === 'pip') return tile === pipTile ? 'pip' : 'hidden';
    if (layout === 'grid') return 'grid';
    // Stack and side keep every game the same size; the program is still the main tile for the
    // final card, the program mark and picture quality.
    if (layout === 'stack' || layout === 'side') {
      return tile === (program ?? shown[0]) ? 'main' : 'grid';
    }
    if (layout === 'single') return pos === 0 ? 'main' : 'hidden';
    return pos === 0 ? 'main' : 'bench';
  };
  // As on the desktop tile: a pick changes only its own tile, and the others follow the default (ez-071).
  const cropFor = (t: TileView): PictureMode | null =>
    hasPicture(t) ? loadPicture(pictureKey(t.source?.id, t.index), PHONE_PICTURE, pictures) : null;
  const wallIds = [...order, ...mounted.filter((i) => !order.includes(i))];
  const items: WallTile[] = wallIds.flatMap((i, pos) => {
    const t = snap.tiles.find((x) => x.index === i);
    if (!t) return [];
    return [
      {
        tile: t,
        game: gameFor(snap, t),
        role: roleFor(i, pos),
        position: pos,
        pinned: !!slots?.pins.includes(i) || snap.pinned === i,
        promoted: !!last && last.kind !== 'manual' && last.incoming === i && snap.now - last.at < STAMP_MS,
        keep: promo && last?.incoming === i ? promo.keep : null,
        crop: cropFor(t),
      },
    ];
  });
  const checkMs = timingMs(COMMERCIAL_CHECK_METER, settings.breakCheckMs);
  const sampleMs = (role: TileRole, t: TileView) => sampleEveryMs(role, t.sampleMs, checkMs, docHidden);
  const maxHeight =
    quality !== 'auto' ? Number(quality) : net === 'cellular' && prefs.cellularCap720 ? 720 : null;
  const clipList = clipStrip({ clips: snap.clips, mode: snap.mode, sources: settings.clipSources });
  const finalUp = items.some((w) => w.role !== 'hidden' && w.tile.brk.state === 'final');

  const menuTile = menu ? snap.tiles.find((t) => t.index === menu.tile) : undefined;
  const pictureTile =
    overlay?.kind === 'picture' ? snap.tiles.find((t) => t.index === overlay.tile) : undefined;

  /** The long-press menu: the desktop tile menu's actions, under the same conditions. */
  function tileMenu(t: TileView): RotaryItem[] {
    const st = t.brk.state;
    const slotPinned = !!slots?.pins.includes(t.index);
    const directorPinned = snap!.pinned === t.index;
    const pinned = slotPinned || directorPinned;
    const later = (next: Overlay) => () => setTimeout(() => setOverlay(next), 0);
    const crop = cropFor(t);
    const items: RotaryItem[] = [];
    if (t.audible) {
      items.push({
        id: 'mute',
        label: 'Mute',
        sub: snap!.directorOn
          ? 'The director has the audio · turn it off in Controls'
          : 'Silence this game · no game is heard',
        icon: 'muted',
        run: () => toggleAudio(t.index),
        disabled: snap!.directorOn,
      });
    } else {
      const autoMuted = listening === t.index && t.brk.muted && !t.kept;
      items.push({
        id: 'listen',
        label: listening === t.index && !autoMuted ? 'Unmute' : 'Listen',
        sub: autoMuted ? 'Auto-muted · the sound comes back on its own' : 'Hear this game',
        icon: 'speaker',
        run: () => listen(t.index),
        disabled: autoMuted,
      });
    }
    if (one || layout !== 'single')
      items.push({
        id: 'watch',
        label: one ? 'Show all games' : 'Show only this game',
        sub: one ? 'Back to your layout' : 'The others keep playing',
        icon: one ? 'grid' : 'watch',
        run: () => toggleOne(t.index),
      });
    items.push({
      id: 'pin',
      label: pinned ? 'Unpin tile' : 'Pin tile',
      sub: pinned ? 'The director may swap it again' : 'Stays featured · comes back after a break',
      icon: 'pin',
      run: () => {
        void (async () => {
          if (pinned) {
            if (directorPinned) await send({ type: 'toggle_pin', tile: t.index });
            if (slotPinned) await send({ type: 'pin_slot', tile: t.index });
            return;
          }
          // Desktop pin: the director yields on a commercial and returns with the audio.
          // The slot pin keeps the tile on the phone's screens while that happens.
          const held = await send({ type: 'toggle_pin', tile: t.index });
          if (!held) return;
          const kept = await send({ type: 'pin_slot', tile: t.index });
          if (!kept) await send({ type: 'toggle_pin', tile: t.index });
        })();
      },
    });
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
        sub: 'Stops the 1-minute close',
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
    // The way to another game sideways, where the board is not under the games.
    if (landscape && shown.length < capacity)
      items.push({
        id: 'add',
        label: 'Add a game',
        sub: 'Pick one for a free screen',
        icon: 'plus',
        run: later({ kind: 'swap', tile: null, liveOnly: false }),
      });
    if (crop)
      items.push({
        id: 'picture',
        label: PICTURE_TEXT.title,
        sub: `${pictureLabel(crop)} · fit, fill, stretch, zoom, 4:3, 16:9`,
        icon: 'crop',
        run: later({ kind: 'picture', tile: t.index }),
      });
    items.push({
      id: 'sync',
      label: 'Score sync',
      sub: `${t.delayMs >= 0 ? '+' : ''}${(t.delayMs / 1000).toFixed(1)} s · in Controls`,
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
        danger: true,
      },
      { id: 'sources', label: 'Sources', sub: 'Add or fix streams', icon: 'plug', run: openSources },
    );
    return items;
  }

  /** A tab, at the bottom or on the rail: its page opens and what is over it closes. */
  const goTab = (next: Tab) => {
    // Live again, already there: its first view, at the top.
    if (next === 'home' && tab === 'home' && !settingsOpen) {
      livePlace.current = newLivePlace();
      setLiveVisit((n) => n + 1);
    }
    setTab(next);
    setFeedsOpen(false);
    setStoryId(null);
    setClip(null);
    setSettingsOpen(false);
    setPage(null);
  };
  // Upright the tabs are always there. Sideways the rail has them, and the games have neither.
  const showRail = landscape && (inSettings || (view === 'mv' && !landscapeWatch));
  const dockShown = watching && chromeUp && !inSettings;
  const heard =
    lt && shown.includes(lt.index) && (lt.audible || lt.brk.muted)
      ? lt.index === program
        ? 'PGM'
        : tileName(lt, lg)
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
      snapshot={snap}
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
        setTab('news');
        setFeedsOpen(true);
      }}
      appUpdate={appUpdate}
    />
  );
  const backdrop = settings.dynamicBackground && (
    <Behind snap={pageSnap} sport={tab === 'news' ? newsFilters.sport : 'all'} still={native.powerSave} />
  );

  return (
    <div
      className="m-app"
      data-theme="floodlight"
      data-view={view}
      data-tab={tab}
      data-covered={covered ? '1' : undefined}
      data-nav={landscape ? undefined : '1'}
      data-dock={dockShown ? '1' : undefined}
      data-toast={laneError && !sheetUp ? '1' : undefined}
      data-landscape={landscapeWatch ? '1' : undefined}
      data-rail={showRail ? '1' : undefined}
      data-menu={menu ? (menu.closing ? 'closing' : 'open') : undefined}
      onPointerDownCapture={secondTap}
    >
      <main
        ref={stage}
        className="m-stage"
        aria-label="Multiview"
        aria-hidden={covered ? true : undefined}
        inert={covered ? true : undefined}
        onPointerDown={(e) => {
          if (!watching) return;
          const at = e.target as HTMLElement;
          pressAt.current = { x: e.clientX, y: e.clientY };
          // A button on a game (It's back, Keep watching, Not a break) only does its own job. The
          // controls stay as they are: sideways they would slide over it under the finger.
          if (at.closest('button, a')) {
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
        <Wall
          key="wall"
          view={view === 'pip' ? 'pip' : wallView(layout)}
          items={items}
          common={{
            listening,
            now: snap.now,
            masterVolume: settings.masterVolume,
            masterMuted: settings.masterMuted || clipSounds,
            sampleMs,
            maxHeight,
            directorOn: snap.directorOn,
            landscape,
            scorebug: prefs.scorebug,
            captions,
            finding: tilesFinding,
            onTap,
            risen,
            controlsUp: dockShown,
            onLongPress: openMenu,
            onItsBack: (tile) => void send({ type: 'its_back', tile }),
            onKeep: (tile) => void keepWatching(tile),
            onKeepOut: keepOut,
            onRemove: removeFromScreen,
            onNotBreak: (tile) => void send({ type: 'not_a_break', tile }),
            onAudio: toggleAudio,
            onListen: listen,
            onSources: openSources,
            onFrame,
            onPlaybackFailed,
            onStreamFrozen,
            onStreamError,
          }}
        />
        {view !== 'pip' && tab === 'multiview' && shown.length === 0 && (
          <NoGamesOn
            variant={landscape ? 'landscape' : 'phone'}
            parked={snap.games.filter((g) => g.status === 'halftime').length}
            firstRun={sourceCount === 0}
            onHome={() => setTab('home')}
            onSummary={snap.daySummary ? () => setOverlay({ kind: 'moments' }) : undefined}
            cause={emptied}
          />
        )}
      </main>

      {hint && hintBox && watching && !sheetUp && !finalUp && (
        <div
          className="m-hintbar"
          role="status"
          style={
            {
              ['--hint-x' as string]: `${hintBox.x}px`,
              ['--hint-y' as string]: `${hintBox.y}px`,
              ['--hint-w' as string]: `${hintBox.maxW}px`,
            } as CSSProperties
          }
        >
          Tap a game for controls
        </div>
      )}
      {showRail && (
        <SideRail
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
            <LivePage
              snap={pageSnap}
              settings={settings}
              shown={slotOrder ?? NO_SCREENS}
              sourceCount={sourceCount}
              key={liveVisit}
              place={livePlace}
              finding={looking}
              onMultiview={showWall}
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
              onTile={watchTile}
              onPlay={playGame}
              onSwitchStream={findAnother}
              onAdd={(tile) =>
                void send({ type: 'add_slot', tile }).then((ok) => ok && say(`${nameOf(tile)} on screen`))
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
              onFull={(room) => fail(fitText(room))}
              // As on the desktop: a star before the settings have loaded would replace the saved list.
              onToggleTeam={settingsReady ? toggleTeam : undefined}
              startAdds={startAdds}
              follow={liveFollow}
              onWatchChannel={(ch) => void watchChannel(ch)}
              channelInGrid={channelInGrid}
              onToggleChannel={toggleChannel}
              onRemoveTile={removeFromScreen}
              onQueuePick={watchTile}
              onMoments={() => setOverlay({ kind: 'moments' })}
              onDataSettings={() => {
                setSettingsOpen(true);
                setPage('data');
              }}
            />
          )}
          {tab === 'news' && backdrop}
          {tab === 'news' && (
            <NewsPage
              bridge={bridge}
              now={snap.now}
              newsRev={snap.newsRev}
              games={snap.games}
              feeds={settings.newsFeeds}
              favorites={settings.favoriteTeams}
              clips={snap.clips}
              strip={clipList}
              wallIds={newsWall}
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
          <FeedsPage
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
            onMessage={fail}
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
            void bridge.openNews(id).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)))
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
              (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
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
      <p className="sr-only" role="status">
        {said}
      </p>
      <ErrorLane error={laneError} over={sheetUp} />
      {watching && (
        <Controls
          layout={prefs.layouts[orientation]}
          orientation={orientation}
          onLayout={(next) => setLayout(orientation, next)}
          one={one ? () => setOne(false) : null}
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
      {view !== 'pip' && <Tabs tab={tab} onTab={goTab} playing={shown.length} hidden={landscape} />}

      {overlay?.kind === 'controls' && (
        <ControlsSheet
          snap={snap}
          settings={settings}
          listening={listening}
          syncTile={overlay.tile ?? null}
          captions={captions}
          onCaptions={setCaptions}
          layout={prefs.layouts[orientation]}
          orientation={orientation}
          quality={quality}
          native={native}
          onClose={() => setOverlay(null)}
          onVolume={setVolume}
          onMute={toggleMute}
          onDirector={(on) => void send({ type: 'set_director', on })}
          onNudge={(tile, delta_ms) => void send({ type: 'nudge_delay', tile, delta_ms })}
          onFollow={(tile, on) => void send({ type: 'set_delay_follow', tile, on })}
          onLayout={(l) => setLayout(orientation, l)}
          onQuality={setQuality}
          follow={follow}
          onList={() => setOverlay({ kind: 'list' })}
          onMoments={() => setOverlay({ kind: 'moments' })}
        />
      )}
      {overlay?.kind === 'moments' && (
        <MomentsSheet
          moments={snap.moments ?? NO_MOMENTS}
          summary={snap.daySummary}
          now={snap.now}
          actions={momentActions}
          onClose={() => setOverlay(null)}
        />
      )}
      {playsGame && (
        <PhoneGameSheet
          key={playsGame.id}
          game={playsGame}
          snap={snap}
          bridge={bridge}
          atPlays
          headlines={snap.news}
          favorites={settings.favoriteTeams}
          onToggleTeam={settingsReady ? toggleTeam : undefined}
          action={
            canShow(playsGame, momentActions.isOpen(playsGame.id)) ? (
              <button
                type="button"
                className="m-btn sm"
                disabled={looking.has(playsGame.id)}
                onClick={() => showMoment(playsGame)}
              >
                {looking.has(playsGame.id) ? MOMENTS_TEXT.finding : MOMENTS_TEXT.show}
              </button>
            ) : null
          }
          dynamicBackground={settings.dynamicBackground}
          still={native.powerSave}
          onClose={() => setPlaysOf(null)}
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
      {menu && menuTile && (
        <RotaryMenu
          key={menu.id}
          tile={menuTile}
          game={gameFor(snap, menuTile)}
          items={tileMenu(menuTile)}
          corner={place.corner}
          closing={menu.closing === true}
          // An entry may have opened something else in its place by now (Swap game, Sources).
          onClose={() =>
            setOverlay((cur) =>
              cur?.kind === 'menu' && cur.id === menu.id ? { ...cur, closing: true } : cur,
            )
          }
          onClosed={() => setOverlay((cur) => (cur?.kind === 'menu' && cur.id === menu.id ? null : cur))}
        />
      )}
      {overlay?.kind === 'picture' && pictureTile && hasPicture(pictureTile) && (
        <PictureSheet
          tile={pictureTile}
          game={gameFor(snap, pictureTile)}
          own={ownPicture(pictureKey(pictureTile.source?.id, pictureTile.index), pictures)}
          base={defaultPicture(PHONE_PICTURE, pictures)}
          onClose={() => setOverlay(null)}
          onPick={(mode) => {
            savePicture(pictureKey(pictureTile.source?.id, pictureTile.index), mode);
            setOverlay(null);
            const now = mode
              ? pictureLabel(mode)
              : `default (${pictureLabel(defaultPicture(PHONE_PICTURE, pictures))})`;
            say(`${nameOf(pictureTile.index)} picture · ${now}`);
          }}
          onDefault={(mode) => {
            saveDefaultPicture(mode);
            setOverlay(null);
            say(`Default picture · ${pictureLabel(mode)}`);
          }}
        />
      )}
      {overlay?.kind === 'swap' && (
        <SwapSheet
          snap={snap}
          tile={overlay.tile}
          shown={slotOrder ?? []}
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
            const found = watchGame(g, (tile) => setPendingAdd(tile, g.id, replace));
            if (replace != null) void during(replace, found);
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
                layouts={prefs.layouts}
                onLayout={setLayout}
                onMargin={setMargin}
                onAutoFocus={(on) => saveSetting('autoLayoutFocus', on)}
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
                    (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
                  )
                }
                onKeepAwake={(on) => saveSetting('keepAwake', on)}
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
