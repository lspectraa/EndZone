import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { DEFAULT_SETTINGS, type Bridge } from './bridge';
import { previewParams } from './bridge/preview';
import { Dock, DockStrip, type AudioReadout, type DockMenu } from './components/Dock';
import { FeedStatus } from './components/FeedStatus';
import { FollowPanel } from './components/FollowPanel';
import type { Quality } from './lib/multiview';
import { Home } from './components/Home';
import { Rail } from './components/Rail';
import { SettingsPanel } from './components/SettingsPanel';
import { Setup, type PadPress } from './components/Setup';
import { clampStep, shouldAutoRunSetup } from './lib/setup';
import type { SectionId } from './components/settings/parts';
import { ShortcutsSheet } from './components/ShortcutsSheet';
import { Stage, type SwapRequest } from './components/Stage';
import { multiviewState } from './lib/multiviewState';
import { Ticker } from './components/Ticker';
import { Toasts, type ToastItem } from './components/Toasts';
import { DEFAULT_NEWS_FILTERS, type NewsFilterState } from './components/news/NewsFilters';
import { FeedsPage } from './components/news/FeedsPage';
import { NewsPage } from './components/news/NewsPage';
import { ClipPlayer } from './components/clips/ClipPlayer';
import { clipStrip, type OpenClip } from './lib/clips';
import { NewsSummary } from './components/news/NewsSummary';
import { TopBar, type AppScreen } from './components/TopBar';
import { useTitlebarPlatform, useWindowChrome } from './lib/titlebar';
import { Wipe } from './components/Wipe';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { useAppUpdate } from './updater/useAppUpdate';
import { setReducedMotion } from './players/demoField';
import type { CapturedFrame } from './players';
import { freeTiles } from './lib/addAtStart';
import { tooEarly } from './lib/beforeStart';
import { showsOnHome } from './lib/boards';
import { gameOpener } from './lib/gameOpener';
import type { ListScope } from './lib/followList';
import { DAY_LIST_CAP } from './lib/liveConfig';
import { useAddAtStart } from './lib/useAddAtStart';
import { useFollowList, type ListFollow } from './lib/useFollowList';
import { channelAddedText, channelKey } from './lib/channels';
import { useChannelTiles } from './lib/useChannelTiles';
import { useLinearChannels } from './lib/useLinearChannels';
import { gameOff, matchup } from './lib/format';
import { loadSettings } from './lib/loadSettings';
import { leagueMatchup } from './lib/sportTabs';
import {
  autoBoard,
  isNamedLayout,
  layoutInfo,
  MAX_DESKTOP_TILES,
  nextLayout,
  type NamedLayout,
} from './lib/slots';
import { useDockTab } from './lib/dockTab';
import { useConnectQuiet } from './lib/connectQuiet';
import { dockAfterExit } from './lib/fullscreen';
import { controlBarFromH, useDockState } from './lib/useDockState';
import { useFullscreenModes } from './lib/useFullscreen';
import { favoriteKey, type FavoriteTeam } from './lib/favorites';
import { breakNotice } from './lib/recommend';
import { BACK, useBackLayer } from './lib/backStack';
import { useControllerInput } from './lib/input/useControllerInput';
import { PAD_PIN, cycleTabs, navScope, sendKey } from './lib/input/focusNav';
import type { PadAction } from './lib/input/gamepad';
import { glyphFor } from './lib/input/activeInput';
import { ControllerHints } from './components/ControllerHints';
import { usePlaybackLife } from './lib/usePlaybackLife';
import {
  fallbackFailedStream,
  gameFindQuery,
  isTileChanged,
  pruneFailedSlate,
  STREAM_FALLBACK_TEXT,
  tileShown,
} from './lib/streamFallback';
import { FOUND_LINGER_MS, useTileFinding } from './lib/streamSearch';
import { replaceFrozenOnDesktop } from './lib/freezeReplace';
import { pickFreezeReplacement } from './lib/freezeSwitch';
import { useKeepAwake } from './lib/keepAwake';
import { usePrefersReducedMotion } from './lib/useReducedMotion';
import type { Command, DisplayMode, GameView, LinearChannel, Settings, Sport, UiSnapshot } from './types';
import { publishNewsArt } from './lib/newsArtStore';
import { ageClock, pageClock } from './lib/pageClock';
import { steady } from './lib/steady';
import type { BracketActions } from './components/bracket/BracketBoard';
import { BracketPage } from './components/bracket/BracketPage';
import { GameSheet, type PageBar } from './components/live/GameSheet';
import type { MomentActions } from './components/moments/MomentList';
import { MomentsDialog } from './components/moments/MomentsDialog';
import { bracketOf, BRACKET_TEXT, NO_BRACKETS } from './lib/bracket';
import { playoffsOf } from './lib/playoffs';
import { MOMENTS_TEXT, NO_MOMENTS } from './lib/moments';
import { countSources } from './lib/countSources';
import { shallowEqual, useSame, useSameList } from './lib/useStable';

/** Wipe timing (mockup: 0.62 s shard pass, screen swaps at 0.3 s, gone by 0.72 s). */
const WIPE_MID_MS = 300;
const WIPE_MS = 720;

/** Before the first snapshot. One value, so nothing that reads the tiles runs again for it. */
const NO_TILES: UiSnapshot['tiles'] = [];
const NO_GAMES: UiSnapshot['games'] = [];
const NO_SCORES: UiSnapshot['scores'] = [];
/** The most headlines the side panel or Live shows. Their ages move the clock both are drawn with. */
const NEWS_SHOWN = 12;
const NO_NEWS: UiSnapshot['news'] = [];
const NO_TEAMS: Settings['favoriteTeams'] = [];

/** The app renders with every snapshot, once a second. These do when something they show changes. */
const LivePage = steady(Home);
const SidePanel = steady(Rail);
const Bar = steady(TopBar);
const ControlBar = steady(Dock);
const ControlStrip = steady(DockStrip);
const NewsScreen = steady(NewsPage);

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** Persisted view preferences (same pattern as the rail toggle). */
function loadPref<T>(key: string, ok: (v: string) => v is T & string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v != null && ok(v) ? (v as T) : null;
  } catch {
    return null;
  }
}
function savePref(key: string, v: string | null) {
  try {
    if (v == null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    // The choice still holds for this session.
  }
}
const isQuality = (v: string): v is Quality => ['auto', '1080', '720', '480'].includes(v);
const short = (g: GameView | undefined, i: number) => (g ? matchup(g) : `Tile ${i + 1}`);

/**
 * The dock's Fullscreen button once that bar can take focus again.
 * Game fullscreen hides the bar (`inert` and `.hide`), so the node that was
 * clicked is still in the document but not a focus target until the bar returns.
 */
function dockFullscreenButton(): HTMLElement | null {
  const dock = document.getElementById('dock');
  if (!(dock instanceof HTMLElement) || dock.classList.contains('hide') || dock.hasAttribute('inert')) {
    return null;
  }
  const btn = dock.querySelector<HTMLElement>(
    'button[aria-label="Fullscreen"], button[aria-label="Exit fullscreen"]',
  );
  if (!(btn instanceof HTMLElement) || !btn.isConnected || btn.closest('[inert]') != null) return null;
  return btn;
}

export function App({ bridge }: { bridge: Bridge }) {
  const [snap, setSnap] = useState<UiSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [sourceCount, setSourceCount] = useState(0);
  const [panel, setPanel] = useState<'settings' | null>(null);
  // First-run setup (ez-007): the open step (1–9), or null. It opens by itself on a first run.
  const [setupStep, setSetupStep] = useState<number | null>(null);
  const [padPress, setPadPress] = useState<PadPress | null>(null);
  const setupChecked = useRef(false);
  // Settings opens on Data from the gear, and on Sources from the Sources button, `S` or a tile.
  const [settingsTab, setSettingsTab] = useState<SectionId>('data');
  const [screen, setScreen] = useState<AppScreen>(() => {
    const browser = bridge.kind === 'browser';
    const opened = browser && typeof location !== 'undefined' ? previewParams(location.search).screen : null;
    if (opened === 'news') return 'news';
    if (opened === 'feeds') return 'feeds';
    if (opened === 'live') return 'home';
    return 'watch';
  });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [summaryId, setSummaryId] = useState<string | null>(null);
  // The clip playing over the page (ez-022). While one is open the live tiles are silent.
  const [clip, setClip] = useState<OpenClip | null>(null);
  // Catch me up (ez-056), and the game a row of it opened the page of. Both are over any screen, so the
  // streams keep playing, and the page is over the list, which is as it was when the page closes.
  const [momentsOpen, setMomentsOpen] = useState(false);
  const [playsOf, setPlaysOf] = useState<GameView | null>(null);
  /** The open playoff bracket, and the game whose page it was opened from (ez-090). */
  const [bracket, setBracket] = useState<{ id: string; from: string | null } | null>(null);
  /** The league whose playoffs are open, from the Sports section (ez-091). */
  const [playoffsSport, setPlayoffsSport] = useState<Sport | null>(null);
  const [newsFilters, setNewsFilters] = useState<NewsFilterState>(DEFAULT_NEWS_FILTERS);
  const channels = useLinearChannels(bridge, settings.savedAddons, true);
  const [railOpen, setRailOpen] = useState(() => {
    try {
      return localStorage.getItem('endzone.rail') !== '0';
    } catch {
      return true;
    }
  });
  // Multiview only. The LIVE plate hides the score row so the grid takes that height.
  const [liveBanner, setLiveBanner] = useState(() => {
    try {
      return localStorage.getItem('endzone.liveBanner') !== '0';
    } catch {
      return true;
    }
  });
  const landed = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [settingsReady, setSettingsReady] = useState(false);
  // One silent update check 1500 ms after settings load; Settings › Updates checks on demand.
  const appUpdate = useAppUpdate({ ready: settingsReady });
  const titlebar = useTitlebarPlatform();
  const chrome = useWindowChrome(titlebar);
  const [localToasts, setLocalToasts] = useState<ToastItem[]>([]);
  const focused = useRef<number | null>(null);
  // ---- multiview v3: layout, master volume, control bar, menus ----
  const [layoutPref, setLayoutPref] = useState<NamedLayout | null>(() =>
    loadPref('endzone.layout', isNamedLayout),
  );
  const [quality, setQualityState] = useState<Quality>(
    () => loadPref('endzone.quality', isQuality) ?? 'auto',
  );
  const [menu, setMenu] = useState<DockMenu>(null);
  const [sheet, setSheet] = useState(false);
  const [liveSheet, setLiveSheet] = useState(false);
  const [swap, setSwap] = useState<SwapRequest | null>(null);
  const [cc, setCc] = useState(false);
  const [popOut, setPopOut] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const visibleRef = useRef<number[]>([]);
  const freezeCool = useRef(new Map<string, number>());
  const freezeBusy = useRef(false);
  // ---- Steam Deck (ez-002): Game Mode detection from the shell. No separate mode to turn on ----
  const [display, setDisplay] = useState<DisplayMode | null>(null);
  useEffect(() => {
    let live = true;
    void bridge
      .displayMode?.()
      .then((d) => live && setDisplay(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bridge]);
  /** SteamOS Game Mode: the window stays app-fullscreen, and hidden tiles pause to save the battery. */
  const deck = display?.gameMode.detected ?? false;
  // App fullscreen is the OS window. The shell turns it on at startup in Game Mode or with
  // --fullscreen (apply_display_at_start). The page reads that frame when it mounts; later
  // changes arrive as window-fullscreen events. Game fullscreen (Y, F, the Dock) is the
  // multiview layout and fullscreens the window with it. Leaving it restores a window this
  // session fullscreened, and leaves a Game Mode or `--fullscreen` window fullscreen.
  const life = usePlaybackLife(deck);
  // Picture samples pause while the app is hidden or its window is minimized (ez-006).
  const [windowAway, setWindowAway] = useState(false);
  useEffect(() => bridge.onWindowAway?.(setWindowAway), [bridge]);
  const away = life.pageHidden || windowAway;
  useKeepAwake({
    enabled: settings.keepAwake,
    visible: screen === 'watch' && !away,
    tiles: snap?.tiles ?? NO_TILES,
    mpvForTuners: settings.useMpvForTuners,
    hold: (on) => void bridge.keepAwake?.(on).catch(() => undefined),
  });
  // Back through the screens you came from (B / Esc on a page with nothing open).
  const trail = useRef<AppScreen[]>([]);
  const [trailLen, setTrailLen] = useState(0);
  const lastScreen = useRef(screen);
  const skipTrail = useRef(false);
  useEffect(() => {
    const prev = lastScreen.current;
    lastScreen.current = screen;
    if (prev === screen) return;
    if (skipTrail.current) {
      skipTrail.current = false;
      return;
    }
    trail.current = [...trail.current, prev].slice(-8);
    setTrailLen(trail.current.length);
  }, [screen]);
  const backScreen = useCallback(() => {
    const t = trail.current;
    let prev = t.pop();
    while (prev != null && prev === lastScreen.current) prev = t.pop();
    setTrailLen(t.length);
    if (prev == null) return;
    skipTrail.current = true;
    setScreen(prev);
  }, []);
  const backToNews = useCallback(() => {
    const t = trail.current;
    if (t[t.length - 1] === 'news') t.pop();
    setTrailLen(t.length);
    skipTrail.current = true;
    setScreen('news');
  }, []);
  const frozen = useMemo(
    () =>
      bridge.kind === 'browser' && typeof location !== 'undefined' && previewParams(location.search).freeze,
    [bridge],
  );
  const {
    appFullscreen,
    gameFullscreen: gameLayout,
    toggleGame,
    escapeGame,
  } = useFullscreenModes({
    screen: screen === 'watch' ? 'multiview' : 'other',
  });
  const gameFullscreen = gameLayout && screen === 'watch';
  const dock = useDockState({
    autoHide: !frozen,
    menuOpen: (menu != null && menu !== 'follow') || sheet || swap != null,
    overlay: gameFullscreen,
  });
  const dockMemory = useRef<{ collapsed: boolean; up: boolean } | null>(null);
  const dockLive = useRef(dock);
  dockLive.current = dock;
  const wasGameFs = useRef(false);
  /** Focus from before fullscreen, put back on the way out. */
  const focusBeforeFs = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(false);
  /**
   * Entered from the dock Fullscreen button. The exit puts focus back on that
   * button once the bar is visible. F and Y clear this and keep whatever had focus.
   */
  const returnToFsButton = useRef(false);
  /** The exit render still has the hidden bar; the next one shows it. */
  const fsButtonWait = useRef(false);
  useEffect(() => {
    const d = dockLive.current;
    if (gameFullscreen && !wasGameFs.current) {
      dockMemory.current = { collapsed: d.collapsed, up: d.up };
      d.quiet();
    } else if (!gameFullscreen && wasGameFs.current) {
      const mem = dockMemory.current;
      dockMemory.current = null;
      if (mem) {
        const next = dockAfterExit(mem);
        if (next.showBar) d.poke();
        else d.settle(next.idle);
      }
      restoreFocus.current = true;
    }
    wasGameFs.current = gameFullscreen;
  }, [gameFullscreen]);
  useEffect(() => {
    if (gameFullscreen || !restoreFocus.current) return;
    if (returnToFsButton.current) {
      const place = (btn: HTMLElement | null) => {
        returnToFsButton.current = false;
        fsButtonWait.current = false;
        restoreFocus.current = false;
        focusBeforeFs.current = null;
        if (btn) btn.focus({ preventScroll: true });
        else document.querySelector<HTMLElement>('#stage')?.focus({ preventScroll: true });
      };
      const btn = dockFullscreenButton();
      if (btn) {
        place(btn);
        return;
      }
      // poke()/settle() above commits the bar on the next render. One wait, then
      // the grid if the button is still hidden or gone.
      if (!fsButtonWait.current && screen === 'watch') {
        fsButtonWait.current = true;
        const timer = window.setTimeout(() => {
          if (!restoreFocus.current || !returnToFsButton.current) return;
          place(dockFullscreenButton());
        }, 0);
        return () => window.clearTimeout(timer);
      }
      place(null);
      return;
    }
    restoreFocus.current = false;
    const back = focusBeforeFs.current;
    focusBeforeFs.current = null;
    const usable =
      back != null &&
      document.contains(back) &&
      !back.hasAttribute('inert') &&
      back.closest('[inert]') == null;
    if (usable) back.focus({ preventScroll: true });
    else document.querySelector<HTMLElement>('#stage')?.focus({ preventScroll: true });
  }, [gameFullscreen, dock.up, screen]);
  const toastSeq = useRef(0);
  const connectQuiet = useConnectQuiet();
  const rm = usePrefersReducedMotion();
  // LIVE rolls in on the first Home render of the session only.
  // Home ⇄ Settings: an amber-then-black shard wipes across; the screen swaps under it at the
  // midpoint. Reduced motion skips the wipe and swaps at once.
  const [wipeKey, setWipeKey] = useState(0);
  const wipeTimers = useRef<number[]>([]);
  const wiping = useRef(false);
  const wipeSeq = useRef(0);
  useEffect(() => () => wipeTimers.current.forEach((t) => window.clearTimeout(t)), []);
  const throughWipe = useCallback(
    (mid: () => void) => {
      if (rm) {
        mid();
        return;
      }
      // Until the screen swaps, a second Esc or click is ignored (as in the mockup). After the
      // swap a new wipe may start; the older wipe's end timer then leaves it alone.
      if (wiping.current) return;
      wiping.current = true;
      wipeSeq.current += 1;
      const seq = wipeSeq.current;
      setWipeKey(seq);
      wipeTimers.current.push(
        window.setTimeout(() => {
          wiping.current = false;
          mid();
        }, WIPE_MID_MS),
      );
      wipeTimers.current.push(
        window.setTimeout(() => {
          if (wipeSeq.current === seq) setWipeKey(0);
        }, WIPE_MS),
      );
    },
    [rm],
  );
  // Focus goes back to whatever opened Settings (the gear, the Sources button, a tile).
  const returnFocus = useRef<HTMLElement | null>(null);
  const openSettings = useCallback(
    () =>
      throughWipe(() => {
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setClip(null);
        setSettingsTab('data');
        setPanel('settings');
      }),
    [throughWipe],
  );
  const openSources = useCallback(
    () =>
      throughWipe(() => {
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setClip(null);
        setSettingsTab('src');
        setPanel('settings');
      }),
    [throughWipe],
  );
  const openClipSettings = useCallback(
    () =>
      throughWipe(() => {
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setClip(null);
        setSettingsTab('news');
        setPanel('settings');
      }),
    [throughWipe],
  );
  // Esc or "← Live" closes Settings. Focus returns to the gear.
  const closeSettings = useCallback(
    () =>
      throughWipe(() => {
        setPanel(null);
        // Sources may have changed in Settings › Sources.
        void countSources(bridge)
          .then(setSourceCount)
          .catch(() => undefined);
        window.setTimeout(() => {
          const back = returnFocus.current;
          returnFocus.current = null;
          if (back?.isConnected && back !== document.body) back.focus();
          else (document.getElementById('open-settings') ?? document.getElementById('stage'))?.focus();
        }, 0);
      }),
    [throughWipe, bridge],
  );

  useEffect(() => setReducedMotion(rm), [rm]);
  useEffect(() => {
    try {
      localStorage.setItem('endzone.rail', railOpen ? '1' : '0');
    } catch {
      // The layout still follows the button for this session.
    }
  }, [railOpen]);
  useEffect(() => {
    try {
      localStorage.setItem('endzone.liveBanner', liveBanner ? '1' : '0');
    } catch {
      // The banner still follows the button for this session.
    }
  }, [liveBanner]);
  useEffect(() => bridge.subscribe(setSnap), [bridge]);
  useEffect(() => {
    if (!snap || landed.current) return;
    landed.current = true;
    if (snap.mode === 'live' && lastScreen.current !== 'home') {
      skipTrail.current = true;
      setScreen('home');
    }
  }, [snap]);
  useEffect(() => {
    let stop = false;
    const pull = () => {
      void countSources(bridge).then((n) => {
        if (!stop) setSourceCount(n);
      });
    };
    pull();
    const id = window.setInterval(pull, 2000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [bridge]);

  const toast = useCallback((text: string) => {
    toastSeq.current += 1;
    const id = `local-${toastSeq.current}`;
    setLocalToasts((t) => [{ id, text }, ...t].slice(0, 5));
  }, []);
  useEffect(
    () =>
      loadSettings(
        bridge,
        (s) => {
          settingsRef.current = s;
          setSettings(s);
          setSettingsReady(true);
        },
        toast,
      ),
    [bridge, toast],
  );
  // Leaving step 8 drops its try-box readout, so arriving (RB from step 7 included) shows Waiting.
  const setupStepWas = useRef(setupStep);
  useEffect(() => {
    if (setupStepWas.current === 8 && setupStep !== 8) setPadPress(null);
    setupStepWas.current = setupStep;
  }, [setupStep]);
  // A first run (no settings saved, no sources): setup opens by itself, once.
  useEffect(() => {
    if (!settingsReady || setupChecked.current) return;
    setupChecked.current = true;
    if (settingsRef.current.setupDone) return;
    void countSources(bridge)
      .then((n) => {
        if (shouldAutoRunSetup(settingsRef.current, n)) setSetupStep(1);
      })
      .catch(() => setSetupStep(1));
  }, [bridge, settingsReady]);
  /** Finishing or skipping setup saves it, so it does not open again on the next launch. */
  const endSetup = useCallback(
    (patch: Partial<Settings> = {}) => {
      setSetupStep(null);
      setPadPress(null);
      void bridge
        .saveSettings({ ...patch, setupDone: true })
        .then((saved) => {
          settingsRef.current = saved;
          setSettings(saved);
        })
        .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
    },
    [bridge, toast],
  );

  const send = useCallback(
    async (cmd: Command) => {
      try {
        const r = await bridge.command(cmd);
        if (!r.ok && r.message) toast(r.message);
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Command failed');
      }
    },
    [bridge, toast],
  );

  // Picture samples can fail closed (no readable frame). Don't toast that once a second.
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

  const focusedTile = useCallback((): number | null => {
    const el = document.activeElement as HTMLElement | null;
    const d = el?.closest?.('[data-tile]')?.getAttribute('data-tile');
    return d != null ? Number(d) : focused.current;
  }, []);

  const snapRef = useRef(snap);
  snapRef.current = snap;
  // News thumbnails read team colours, logos and league marks from the snapshot (ez-012).
  useEffect(() => publishNewsArt(snap), [snap]);
  // The page's own clock, so a control and the opener agree on when a game may be opened.
  const opener = useMemo(
    () => gameOpener(bridge, (id) => tooEarly(snapRef.current?.games ?? [], id, Date.now())),
    [bridge],
  );
  const findingRef = useRef(false);
  const queued = useRef<GameView[][]>([]);
  /** Resolves to whether one of them went up on the multiview. */
  const play = useCallback(
    async (list: GameView[]): Promise<boolean> => {
      if (list.length === 0) return false;
      if (findingRef.current) {
        queued.current.push(list);
        return false;
      }
      findingRef.current = true;
      let shown = false;
      try {
        let batch: GameView[] | undefined = list;
        while (batch && batch.length > 0) {
          let first: number | null = null;
          const fresh = batch.filter(
            (g) => !snapRef.current?.tiles.some((t) => t.gameId === g.id && t.source),
          );
          const note = breakNotice(fresh);
          if (note) toast(note);
          for (const g of batch) {
            const already = snapRef.current?.tiles.find((t) => t.gameId === g.id && t.source);
            if (already) {
              if (first == null) first = already.index;
              continue;
            }
            setPendingId(g.id);
            try {
              const { tile, mapped } = await opener.open(g.id);
              if (!mapped.ok) {
                toast(mapped.message ?? `Could not open ${matchup(g)}`);
                continue;
              }
              if (first == null) first = tile;
            } catch (e) {
              toast(e instanceof Error ? e.message : `No stream for ${matchup(g)}`);
            }
          }
          if (first != null) {
            await send({ type: 'feature', tile: first });
            setScreen('watch');
            shown = true;
          }
          batch = queued.current.shift();
        }
      } finally {
        findingRef.current = false;
        setPendingId(null);
      }
      return shown;
    },
    [opener, send, toast],
  );
  // ---- the Moments timeline (ez-056) ----
  const openMoments = useCallback(() => setMomentsOpen(true), []);
  const closeMoments = useCallback(() => {
    setMomentsOpen(false);
    setPlaysOf(null);
    setBracket(null);
    setPlayoffsSport(null);
  }, []);
  /** The playoff bracket (ez-090). The core reads its structure once it is on screen. */
  const openBracket = useCallback(
    (id: string, from: string | null = null) => {
      closeMoments();
      setBracket({ id, from });
      void send({ type: 'open_bracket' });
    },
    [closeMoments, send],
  );
  /** Any league's playoffs (ez-091). The core reads them when this is sent, and not again after. */
  const openPlayoffs = useCallback(
    (sport: Sport) => {
      closeMoments();
      setPlayoffsSport(sport);
      void send({ type: 'open_bracket', sport });
    },
    [closeMoments, send],
  );
  /** Show this game. The list stays up while the stream is looked for, and when there is none. */
  const showMoment = useCallback(
    (game: GameView) => void play([game]).then((shown) => shown && closeMoments()),
    [play, closeMoments],
  );

  const { tileOf: channelTileOf, open: openChannel } = useChannelTiles(bridge, snap?.tiles ?? NO_TILES);
  /** Look a channel's stream up and put it on a tile, then `then` with the tile. */
  const findChannel = useCallback(
    async (ch: LinearChannel, then: (tile: number) => void | Promise<void>) => {
      setPendingId(channelKey(ch));
      try {
        await then(await openChannel(ch));
      } catch (e) {
        toast(e instanceof Error ? e.message : `No stream for ${ch.name}`);
      } finally {
        setPendingId(null);
      }
    },
    [openChannel, toast],
  );
  const watchChannel = useCallback(
    (ch: LinearChannel) =>
      findChannel(ch, async (tile) => {
        await send({ type: 'feature', tile });
        setScreen('watch');
      }),
    [findChannel, send],
  );

  const removeTile = useCallback(
    (tile: number) => {
      const id = snapRef.current?.tiles.find((t) => t.index === tile)?.source?.id;
      const run = id ? bridge.removeSource(id) : bridge.assignSource(tile, null);
      void run
        .then((s) => setSourceCount(s.sources.length))
        .catch((e) => toast(e instanceof Error ? e.message : 'Could not remove the stream'));
    },
    [bridge, toast],
  );

  // ---- multiview v3 actions ----
  const layoutAuto = layoutPref == null;
  const layout: NamedLayout =
    layoutPref ??
    autoBoard(snap?.tiles ?? [], snap?.featured ?? null, [], snap?.autoStyle, snap?.autoOn).layout;
  /** Add at game start (ez-020): a free tile of the picked layout. Auto grows up to the whole board. */
  const freeHere = (s: UiSnapshot, placed: ReadonlySet<number>) =>
    freeTiles(s.tiles, placed, layoutPref ? layoutInfo(layoutPref).tiles : MAX_DESKTOP_TILES);
  const followRef = useRef<ListFollow | null>(null);
  const startAdds = useAddAtStart({
    snap,
    opener,
    free: (s, placed) => (followRef.current ? followRef.current.spare(s, placed) : freeHere(s, placed)),
    toast,
  });
  /** Watch a Recommended today list (ez-027), on the same tiles. */
  const follow = useFollowList({
    snap,
    bridge,
    opener,
    favorites: settings.favoriteTeams,
    cap: DAY_LIST_CAP.desktop,
    clock: () => Date.now(),
    free: freeHere,
    startAdds,
    toast,
  });
  followRef.current = follow;
  const pickList = (scope: ListScope | null) => {
    setMenu(null);
    if (scope) follow.start(scope);
    else follow.stop();
  };
  const setLayout = useCallback(
    (id: NamedLayout | 'auto') => {
      setMenu(null);
      if (id === 'auto') {
        setLayoutPref(null);
        savePref('endzone.layout', null);
        toast('Layout · Auto');
        return;
      }
      setLayoutPref(id);
      savePref('endzone.layout', id);
      const info = layoutInfo(id);
      toast(`Layout · ${info.label} · ${info.tiles} on screen`);
    },
    [toast],
  );
  const setQuality = useCallback((q: Quality) => {
    setQualityState(q);
    savePref('endzone.quality', q);
  }, []);
  const saveTimer = useRef<number | null>(null);
  useEffect(() => () => void (saveTimer.current != null && window.clearTimeout(saveTimer.current)), []);
  /** Master volume / mute: applied at once, saved shortly after (a drag sends many values). */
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
  const toggleMute = useCallback(() => {
    const muted = !settingsRef.current.masterMuted;
    setMaster({ masterMuted: muted });
    toast(muted ? 'All streams muted' : 'Sound back on');
  }, [setMaster, toast]);
  const nudgeVolume = useCallback(
    (delta: number) => {
      const v = Math.max(0, Math.min(100, Math.round(settingsRef.current.masterVolume + delta)));
      setMaster({
        masterVolume: v,
        ...(settingsRef.current.masterMuted && delta > 0 ? { masterMuted: false } : {}),
      });
    },
    [setMaster],
  );
  const tab = useDockTab({ barUp: dock.up, enabled: screen === 'watch' });
  const revealTab = tab.reveal;
  const dismissTab = tab.dismiss;
  const [tabFocused, setTabFocused] = useState(false);
  const stripRef = tab.stripRef;
  useEffect(() => {
    const sync = () => {
      const a = document.activeElement;
      setTabFocused(a instanceof HTMLElement && stripRef.current?.contains(a) === true);
    };
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', sync);
    sync();
    return () => {
      document.removeEventListener('focusin', sync);
      document.removeEventListener('focusout', sync);
    };
  }, [stripRef]);
  // Hiding the fullscreen bar must not focus Controls. That hold keeps the tab
  // on the picture. Focus that was in the bar moves to the grid so the tab can tuck.
  // The tab still reveals on its own when focus is actually inside it.
  const parkDockFocus = useCallback(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return;
    const inBar =
      dockLive.current.dockRef.current?.contains(active) || tab.stripRef.current?.contains(active);
    if (!inBar) return;
    document.querySelector<HTMLElement>('#stage')?.focus({ preventScroll: true });
  }, [tab.stripRef]);
  const setCollapsed = useCallback(
    (c: boolean) => {
      if (gameFullscreen) {
        if (c) {
          parkDockFocus();
          dock.quiet();
          setMenu(null);
        } else dock.poke();
        return;
      }
      dock.setCollapsed(c);
      if (c) {
        setMenu(null);
        revealTab();
      }
    },
    [dock, gameFullscreen, revealTab, parkDockFocus],
  );
  // Esc order: a feed editor, then a swap or menu, then fullscreen, then a focused
  // Controls tab, then unpin. Fullscreen wins over the tab so one Esc leaves the
  // screen instead of only tucking the tab.
  const dismissFocusedTab = useCallback(() => {
    if (!dismissTab()) return false;
    const idx = focusedTile() ?? snapRef.current?.featured ?? null;
    const tile =
      idx != null ? document.querySelector<HTMLElement>(`[data-tile="${idx}"]:not([inert])`) : null;
    (tile ?? document.querySelector<HTMLElement>('#stage'))?.focus({ preventScroll: true });
    return true;
  }, [dismissTab, focusedTile]);
  /** Hear this tile while the director is off. It also lifts the master mute. */
  const giveAudio = useCallback(
    (tile: number) => {
      if (snapRef.current?.directorOn) return;
      const t = snapRef.current?.tiles.find((x) => x.index === tile);
      if (settingsRef.current.masterMuted) setMaster({ masterMuted: false });
      void send({ type: 'set_audio_tile', tile });
      const g = snapRef.current?.games.find((x) => x.id === t?.gameId);
      if (t && t.brk.muted && !(t.brk.state === 'final' && t.kept))
        toast(`Audio → tile ${tile + 1} · auto-muted until it’s back`);
      else toast(`Audio → tile ${tile + 1} · ${short(g, tile)}`);
    },
    [send, setMaster, toast],
  );
  /** Keep watching (K): the final stays up; if it held the audio when it went final, the sound comes back (R11). */
  const keepWatching = useCallback(
    async (tile: number) => {
      const s = snapRef.current;
      const t = s?.tiles.find((x) => x.index === tile);
      if (!t || t.brk.state !== 'final') return;
      await send({ type: 'keep_stream', tile });
      if (s?.audioTile === tile) toast(`Tile ${tile + 1} keeps playing · sound on`);
      else if (t.hadAudio && !s?.directorOn) {
        await send({ type: 'set_audio_tile', tile });
        toast(`Tile ${tile + 1} keeps playing · sound back on`);
      } else if (!s?.directorOn) toast(`Tile ${tile + 1} keeps playing · press Listen for its sound`);
      else toast(`Tile ${tile + 1} keeps playing`);
    },
    [send, toast],
  );
  const makeMain = useCallback(
    (tile: number) => {
      if (snapRef.current?.pinned === tile) return;
      void send({ type: 'toggle_pin', tile });
    },
    [send],
  );
  const removeWithToast = useCallback(
    (tile: number) => {
      removeTile(tile);
      toast(`Tile ${tile + 1} removed`);
    },
    [removeTile, toast],
  );
  /** A channel card's Multiview button (ez-030): a tile for it, or its tile away. Live stays open. */
  const toggleChannel = useCallback(
    (ch: LinearChannel) => {
      const tile = channelTileOf(ch);
      if (tile != null) removeWithToast(tile);
      else void findChannel(ch, (at) => toast(channelAddedText(ch, at)));
    },
    [channelTileOf, findChannel, removeWithToast, toast],
  );
  const tileFinding = useTileFinding();
  const openGame = useCallback(
    async (gameId: string, replacing: number, final: boolean): Promise<number | null> => {
      const g = snapRef.current?.games.find((x) => x.id === gameId);
      try {
        const { tile, mapped } = await opener.open(gameId);
        if (!mapped.ok) {
          toast(mapped.message ?? `Could not open ${g ? matchup(g) : 'that game'}`);
          return null;
        }
        if (final && tile !== replacing) removeTile(replacing);
        toast(`Tile ${replacing + 1} · ${short(g, tile)}`);
        return tile;
      } catch (e) {
        toast(e instanceof Error ? e.message : `No stream for ${g ? matchup(g) : 'that game'}`);
        return null;
      }
    },
    [opener, removeTile, toast],
  );
  const switchFrozen = useCallback(
    async (tile: number) => {
      if (freezeBusy.current) return;
      const snap = snapRef.current;
      if (!snap) return;
      const frozen = snap.tiles.find((t) => t.index === tile);
      const pick = pickFreezeReplacement(snap, {
        frozenTile: tile,
        displayed: visibleRef.current,
        cooldown: freezeCool.current,
        now: Date.now(),
      });
      if (!pick) return;
      freezeBusy.current = true;
      if (frozen?.gameId) freezeCool.current.set(frozen.gameId, Date.now());
      try {
        const incoming = pick.tile != null ? snap.tiles.find((t) => t.index === pick.tile) : undefined;
        const ok = await replaceFrozenOnDesktop(
          {
            command: async (cmd) => {
              const result = await bridge.command(cmd);
              if (!result.ok && result.message) toast(result.message);
              return result;
            },
            assignSource: (at, sourceId) => bridge.assignSource(at, sourceId),
            open: (gameId) => opener.open(gameId),
            listSources: () => bridge.listSources(),
          },
          {
            frozenTile: tile,
            frozenSourceId: frozen?.source?.id ?? null,
            pick,
            incomingSourceId: incoming?.source?.id ?? null,
          },
        );
        if (ok) toast('Switched away from a frozen stream');
        else freezeCool.current.set(pick.gameId, Date.now());
      } catch {
        freezeCool.current.set(pick.gameId, Date.now());
      } finally {
        freezeBusy.current = false;
      }
    },
    [bridge, opener, toast],
  );
  const openSwap = useCallback((tile: number, anchor: DOMRect | null, liveOnly: boolean) => {
    setMenu(null);
    setSwap((cur) => (cur?.tile === tile && cur.liveOnly === liveOnly ? null : { tile, anchor, liveOnly }));
  }, []);
  const openMenu = useCallback(
    (m: DockMenu) => {
      if (m && m !== 'follow' && !dock.up) {
        if (gameFullscreen) dock.poke();
        else dock.setCollapsed(false);
      }
      setMenu(m);
    },
    [dock, gameFullscreen],
  );

  const board = multiviewState(snap?.tiles ?? [], sourceCount);
  /**
   * Where L opens the list picker: beside the followed list in the side panel, or over the control
   * bar's List button when the panel is hidden. With no games on there is no control bar, so the panel
   * shows for as long as the picker is open. The saved choice to hide it does not change.
   */
  const listMenuAt = useRef<'list' | 'follow'>('list');
  listMenuAt.current =
    !gameFullscreen && (board.kind === 'noGames' || (follow.followed != null && railOpen))
      ? 'follow'
      : 'list';
  // The panel hides in game fullscreen, and its picker with it.
  useEffect(() => {
    if (gameFullscreen) setMenu((m) => (m === 'follow' ? null : m));
  }, [gameFullscreen]);
  /** The Panel button and a controller's View. A list picker open in the panel closes with it. */
  const toggleRail = useCallback(() => {
    setMenu((m) => (m === 'follow' ? null : m));
    setRailOpen((on) => !on);
  }, []);

  const syncIndex = selected ?? snap?.featured ?? null;
  const syncTile = snap?.tiles.find((t) => t.index === syncIndex) ?? null;

  // ---- Back (Esc, a controller's B): each open thing is a layer; the top one closes ----
  useBackLayer(swap != null, () => setSwap(null), BACK.overlay);
  useBackLayer(menu != null, () => setMenu(null), BACK.overlay);
  useBackLayer(sheet, () => setSheet(false), BACK.overlay);
  // Game fullscreen: B / Esc leaves the layout before unpinning, and leaves the OS window
  // when this session fullscreened it. In Game Mode the window stays fullscreen, because under
  // gamescope a window that leaves it renders small.
  useBackLayer(gameFullscreen, () => void escapeGame(), BACK.fullscreen);
  // #19: Esc on a focused Controls tab tucks it and puts focus back on the grid. Active only
  // while focus is inside that tab, so B / Esc elsewhere keeps its usual order.
  useBackLayer(screen === 'watch' && tabFocused, dismissFocusedTab, BACK.dockTab);
  useBackLayer(screen === 'watch' && snap?.pinned != null, () => void send({ type: 'unpin' }), BACK.oneGame);
  useBackLayer(screen === 'feeds', backToNews, BACK.feeds);
  useBackLayer(trailLen > 0 && screen !== 'feeds', backScreen, BACK.tab);

  // ---- Controller buttons beyond move / A / B (docs/CONTROLLER.md) ----
  const focusCurrentPage = () =>
    window.setTimeout(
      () => document.querySelector<HTMLElement>('.top .nav [aria-current="page"]')?.focus(),
      0,
    );
  const onPadAction = (a: PadAction) => {
    if (setupStep != null) {
      // Setup is open: LB / RB move between steps (or Settings' sections when Menu opened it
      // over setup); Menu still opens Settings. The rest wait until setup is done.
      // Step 8's try box records a press only while that step is already showing and Settings
      // is not over it. RB into the step, LB / RB under Settings, and Menu must not stick.
      const onTryStep = setupStep === 8 && !panel && a !== 'prevTab' && a !== 'nextTab' && a !== 'menu';
      if (onTryStep) setPadPress({ action: a, at: performance.now() });
      if (a !== 'menu' && a !== 'prevTab' && a !== 'nextTab') return;
      if (!panel && a !== 'menu') {
        setSetupStep((n) => (n == null ? n : clampStep(n + (a === 'nextTab' ? 1 : -1))));
        return;
      }
    }
    switch (a) {
      case 'mute':
        // Same as M: every stream. One tile's sound is in its menu (View).
        toggleMute();
        return;
      case 'fullscreen':
        goFullscreen();
        return;
      case 'pin': {
        // R3: pin or unpin the focused multiview tile. On a Live channel card it presses the
        // card's own pin. Enter is the keyboard's pin, a tile's menu has it too.
        if (panel || document.querySelector('[aria-modal="true"]')) return;
        const el = document.activeElement;
        const tile = el?.closest<HTMLElement>('[data-tile]');
        if (screen === 'watch' && tile) {
          void send({ type: 'toggle_pin', tile: Number(tile.dataset.tile) });
          return;
        }
        const own = el?.closest('[data-item-menu]')?.querySelector<HTMLElement>(`[${PAD_PIN}]`);
        if (own) own.click();
        else toast('Focus a multiview tile to pin it');
        return;
      }
      case 'prevTab':
      case 'nextTab': {
        const step = a === 'nextTab' ? 1 : -1;
        // Inside Settings (or another dialog with tabs): its sections.
        const scope = navScope(document.activeElement);
        if (scope !== document && cycleTabs(scope, step)) return;
        // Another dialog is open over the page: it stays (B closes it).
        if (panel || sheet || document.querySelector('[aria-modal="true"]')) return;
        // Otherwise the pages: Live · Multiview · News. A menu or picker open on this page closes.
        const pages: AppScreen[] = ['home', 'watch', 'news'];
        const at = pages.indexOf(screen === 'feeds' ? 'news' : screen);
        setMenu(null);
        setSwap(null);
        setScreen(pages[(at + step + pages.length) % pages.length] ?? 'watch');
        focusCurrentPage();
        return;
      }
      case 'menu':
        if (panel) closeSettings();
        else openSettings();
        return;
      case 'view': {
        // The side panel. On a focused multiview tile: that tile's menu (every tile action).
        if (panel) return;
        const tile = document.activeElement?.closest<HTMLElement>('[data-tile]');
        if (screen === 'watch' && tile) sendKey('ContextMenu', tile);
        else if (screen === 'watch' && gameLayout) toast('The side panel shows outside fullscreen');
        else toggleRail();
        return;
      }
      case 'volumeDown':
        nudgeVolume(-5);
        return;
      case 'volumeUp':
        nudgeVolume(5);
        return;
      default:
        return;
    }
  };
  const { input, adjusting } = useControllerInput({
    onAction: onPadAction,
    onTyping: () => {
      if (deck) toast('Press Steam + X for the on-screen keyboard');
    },
    nativePads: bridge.onPads ? (cb) => bridge.onPads?.(cb) ?? (() => undefined) : undefined,
    deck,
  });

  const toggleOverlay = dock.toggleOverlay;
  const dockUp = dock.up;
  const dockCollapsed = dock.collapsed;
  const openDock = dock.poke;
  const rememberFullscreenFocus = useCallback(() => {
    if (gameLayout) return;
    returnToFsButton.current = false;
    fsButtonWait.current = false;
    const active = document.activeElement;
    focusBeforeFs.current =
      active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        ? active
        : null;
  }, [gameLayout]);
  /** Y from another page: the Multiview opens, then goes game-fullscreen. */
  const fsOnArrival = useRef(false);
  /**
   * Y: game fullscreen (app chrome hidden, the grid fills the window) and the app window,
   * the same as F on the Multiview. Only the Multiview may enter, so from Live or News Y
   * opens it first (F stays put). A window that was already fullscreen stays that way on exit.
   */
  const goFullscreen = useCallback(() => {
    if (screen === 'watch') {
      rememberFullscreenFocus();
      void toggleGame();
      return;
    }
    // A dialog over the page stays (B closes it).
    if (document.querySelector('[aria-modal="true"]')) return;
    fsOnArrival.current = true;
    setMenu(null);
    setSwap(null);
    setScreen('watch');
  }, [screen, rememberFullscreenFocus, toggleGame]);
  useEffect(() => {
    if (screen !== 'watch' || !fsOnArrival.current) return;
    fsOnArrival.current = false;
    returnToFsButton.current = false;
    fsButtonWait.current = false;
    void toggleGame();
  }, [screen, toggleGame]);
  // Keyboard map (NOTES "Keyboard map"): arrows move focus (useControllerInput), 1–8 focus a tile,
  // Enter pin (on the tile), Z make main, W swap,
  // G next layout, Esc goes back (backStack: menus, unpin, pages) · M mute all, − / + volume, V hear this tile
  // (only while the director is off; otherwise the audio follows the director) ·
  // H controls, Esc tucks a focused Controls tab (fullscreen exit, when that mode exists,
  // runs first), , . score sync, R retry · D, B, N, K keep watching, S sources · Q, C, P, F, / search, ?.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (panel || sheet || liveSheet || clip || momentsOpen || playsOf || bracket || playoffsSport) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return;
      if (/^[1-8]$/.test(e.key)) {
        const el = document.querySelector<HTMLElement>(`[data-tile="${Number(e.key) - 1}"]:not([inert])`);
        if (el) {
          e.preventDefault();
          el.focus();
        }
        return;
      }
      const k = e.key.toLowerCase();
      // Esc is the one back handler's (useControllerInput → backStack.goBack): it closes a swap
      // picker or menu, then unpins, then leaves Feeds for News, then the page you came from.
      if (e.key === 'Escape') return;
      const inside = (sel: string) => e.target instanceof Element && e.target.closest(sel) != null;
      const t = focusedTile() ?? snap?.featured ?? null;
      const tv = snap?.tiles.find((x) => x.index === t);
      const needTile = () => {
        if (t == null) toast('Focus a tile first (1–8)');
        return t != null;
      };
      if (k === '-' || k === '=' || k === '+') {
        // The arrows move focus (keyboard, controller, Steam layouts alike); − / + set the volume.
        if (inside('[role="slider"], input[type="range"]')) return;
        nudgeVolume(k === '-' ? -5 : 5);
      } else if (k === 'd' && snap) void send({ type: 'set_director', on: !snap.directorOn });
      else if (k === 's') openSources();
      else if (k === 'b' || k === 'n') {
        const ft = focusedTile();
        if (ft == null) toast('Focus a tile first (1–8)');
        else void send({ type: k === 'b' ? 'its_back' : 'not_a_break', tile: ft });
      } else if (k === 'm') toggleMute();
      else if (k === 'g') setLayout(nextLayout(layout));
      else if (k === 'h') {
        if (gameFullscreen) {
          if (dockUp) parkDockFocus();
          toggleOverlay();
        } else {
          const next = controlBarFromH(dockCollapsed, dockUp);
          if (next === 'open') openDock();
          else setCollapsed(next === 'collapse');
        }
      } else if (k === '?') setSheet(true);
      else if (k === 'q') openMenu(menu === 'quality' ? null : 'quality');
      else if (k === 'l') {
        if (screen !== 'watch') return;
        const at = listMenuAt.current;
        openMenu(menu === at ? null : at);
      } else if (k === 'c') setCc((on) => !on);
      else if (k === 'p') setPopOut((on) => !on);
      else if (k === 'f') {
        rememberFullscreenFocus();
        void toggleGame();
      } else if (k === 'k') {
        if (tv?.brk.state === 'final' && !tv.kept) void keepWatching(tv.index);
        else toast('No final card on this tile');
      } else if (k === 'z') {
        if (needTile()) makeMain(t!);
      } else if (k === 'v') {
        if (!snap?.directorOn && needTile()) giveAudio(t!);
      } else if (k === 'w') {
        if (needTile()) {
          const btn = document.querySelector<HTMLElement>(`[data-tile="${t}"] [aria-label^="Swap the game"]`);
          openSwap(t!, btn?.getBoundingClientRect() ?? null, false);
        }
      } else if (k === 'j') setScreen('news');
      else if (k === 'r') {
        const retry =
          t != null ? document.querySelector<HTMLElement>(`[data-tile="${t}"] .play-error .btn`) : null;
        if (retry) retry.click();
        else toast('Nothing to retry');
      } else if (k === ',' || k === '.') {
        if (syncIndex == null) toast('Focus a tile first (1–8)');
        else void send({ type: 'nudge_delay', tile: syncIndex, delta_ms: k === ',' ? -500 : 500 });
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    panel,
    sheet,
    liveSheet,
    clip,
    momentsOpen,
    playsOf,
    bracket,
    playoffsSport,
    menu,
    snap,
    send,
    toast,
    focusedTile,
    nudgeVolume,
    toggleMute,
    setLayout,
    layout,
    setCollapsed,
    dismissFocusedTab,
    dockUp,
    dockCollapsed,
    toggleOverlay,
    openDock,
    parkDockFocus,
    rememberFullscreenFocus,
    openMenu,
    toggleGame,
    gameFullscreen,
    keepWatching,
    makeMain,
    giveAudio,
    openSwap,
    syncIndex,
    openSources,
    screen,
  ]);

  const readAudio = (): AudioReadout => {
    const a = snap?.audioTile ?? null;
    const at = snap?.tiles.find((x) => x.index === a);
    if (a == null || !at) return { tile: 'none', autoMuted: false };
    const held = at.brk.state === 'final' && at.kept;
    const g = at.gameId ? snap?.games.find((x) => x.id === at.gameId) : undefined;
    return {
      tile: `T${a + 1}`,
      autoMuted: gameOff(at.brk.state) && !held,
      game: g ? leagueMatchup(g) : undefined,
    };
  };
  const audio = useSame(readAudio());
  const sync = useSame({
    tile: (syncTile?.index ?? 0) + 1,
    delayMs: syncTile?.delayMs ?? 0,
    auto: !syncTile?.delayLocked,
    source: syncTile?.source?.typeLabel ?? '',
    detail: syncTile?.source?.detail ?? '',
  });
  const back = useSame(glyphFor(input, 'back') ?? { text: 'Esc', name: 'Escape' });

  const dockProps = {
    up: dock.up,
    away: tab.away,
    stripRef: tab.stripRef,
    collapsed: dock.collapsed,
    onCollapse: setCollapsed,
    dockRef: dock.dockRef,
    sync: syncTile ? sync : null,
    onNudge: (delta: number) =>
      syncIndex != null && void send({ type: 'nudge_delay', tile: syncIndex, delta_ms: delta }),
    onSyncAuto: (follow: boolean) =>
      syncIndex != null && void send({ type: 'set_delay_follow', tile: syncIndex, on: follow }),
    volume: settings.masterVolume,
    muted: settings.masterMuted,
    onVolume: (v: number) =>
      setMaster({ masterVolume: v, ...(settings.masterMuted && v > 0 ? { masterMuted: false } : {}) }),
    onMute: toggleMute,
    audio,
    tiles: snap?.tiles.filter((x) => x.gameId != null).length ?? 0,
    back,
    layout,
    layoutAuto,
    onLayout: setLayout,
    menu,
    onMenu: openMenu,
    follow,
    onList: pickList,
    directorOn: snap?.directorOn ?? true,
    onDirector: () => snap && void send({ type: 'set_director', on: !snap.directorOn }),
    quality,
    onQuality: setQuality,
    qualityTile: syncTile ? syncTile.index + 1 : null,
    cc,
    onCaptions: () => setCc((on) => !on),
    popOut,
    onPopOut: () => setPopOut((on) => !on),
    fullscreen: gameFullscreen,
    onFullscreen: () => {
      if (!gameLayout) {
        returnToFsButton.current = true;
        fsButtonWait.current = false;
        focusBeforeFs.current = null;
      }
      void toggleGame();
    },
    onShortcuts: () => setSheet(true),
  };

  const games = snap?.games ?? NO_GAMES;
  // Failures remembered for a game last only while that game is on the slate (ez-061).
  useEffect(() => {
    if (!snap) return;
    pruneFailedSlate(snap.games);
  }, [snap]);
  const featuredTile = snap?.tiles.find((t) => t.index === snap.featured);
  // The button legend: a controller in use.
  const hintsOn = input.active === 'pad';
  // Focus-ring class on <html>: menus render outside the app (portals) and need it too.
  useEffect(() => {
    document.documentElement.classList.toggle('ez-pad', input.active === 'pad');
  }, [input.active]);
  /** The list picker is open in the side panel, which shows for it even when it is hidden. */
  const pickingInPanel = screen === 'watch' && snap != null && !gameFullscreen && menu === 'follow';
  const railShown = railOpen || pickingInPanel;
  const listInPanel = pickingInPanel || (screen === 'watch' && follow.followed != null);
  const toasts: ToastItem[] = [
    ...localToasts,
    ...(snap?.toasts ?? []).map((t) => ({ id: `e-${t.id}`, text: t.text })),
  ];

  const goHome = useCallback(() => setScreen('home'), []);
  const goWatch = useCallback(() => setScreen('watch'), []);
  const goNews = useCallback(() => setScreen('news'), []);
  const toggleBanner = useCallback(() => setLiveBanner((on) => !on), []);
  const topBar: ComponentProps<typeof TopBar> = useSame({
    mode: snap?.mode ?? 'demo',
    sourceCount,
    onSources: openSources,
    onSettings: openSettings,
    onHome: goHome,
    onWatch: goWatch,
    onNews: goNews,
    screen,
    railOpen,
    onToggleRail: toggleRail,
    titlebar,
    maximized: chrome.maximized,
    windowFocused: chrome.focused,
    onMinimize: chrome.minimize,
    onToggleMaximize: chrome.toggleMaximize,
    onClose: chrome.close,
    liveBanner,
    onToggleLiveBanner: screen === 'watch' ? toggleBanner : undefined,
  });
  /** The same bar on the game page, which covers this one. */
  const pageBar: PageBar = useCallback((page) => <TopBar {...topBar} {...page} />, [topBar]);

  // ---- What Live and the side panel show. All of it stays the same object until it changes. ----
  const now = pageClock(games, Date.now());
  const ticker = useMemo(() => games.filter((g) => showsOnHome(g, now)), [games, now]);
  const moments = snap?.moments ?? NO_MOMENTS;
  const daySummary = snap?.daySummary ?? null;
  const newsAt = snap
    ? ageClock([...snap.news.slice(0, NEWS_SHOWN), ...(snap.clips ?? []), ...moments.slice(-1)], snap.now)
    : 0;
  const openTiles = useSameList(
    (snap?.tiles ?? NO_TILES)
      .filter((t) => t.source)
      .map((t) => ({
        index: t.index,
        gameId: t.gameId,
        sourceId: t.source?.id ?? null,
        label: t.source?.label ?? null,
        featured: t.index === snap?.featured,
        audible: t.audible,
        inBreak: t.brk.muted || ['break', 'halftime', 'intermission', 'delay'].includes(t.brk.state),
      })),
    shallowEqual,
  );
  const channelInGrid = useCallback((ch: LinearChannel) => channelTileOf(ch) != null, [channelTileOf]);
  const momentActions: MomentActions = useMemo(
    () => ({
      games,
      isOpen: (id) => openTiles.some((t) => t.gameId === id),
      isFinding: (id) => id === pendingId,
      show: showMoment,
      openPlays: setPlaysOf,
    }),
    [games, openTiles, pendingId, showMoment],
  );
  const bracketActions: BracketActions = useMemo(
    () => ({ ...momentActions, open: setPlaysOf }),
    [momentActions],
  );
  const brackets = snap?.brackets ?? NO_BRACKETS;
  /** That game, as the board has it now. */
  const playsGame = playsOf && (games.find((g) => g.id === playsOf.id) ?? playsOf);
  const playsOpen = playsGame != null && openTiles.some((t) => t.gameId === playsGame.id);
  const playoffs = playoffsSport && snap ? playoffsOf(snap, playoffsSport) : null;
  const atBracket = bracket != null || playoffs != null;
  const playsBracket = playsGame && !atBracket ? bracketOf(brackets, playsGame) : undefined;
  /** The top bar over that page. A tab in it leaves the page, also the one for the screen under it. */
  const playsBar: PageBar = ({ controls }) => {
    const leave = (go: () => void) => () => {
      closeMoments();
      go();
    };
    return (
      <TopBar
        {...topBar}
        controls={controls}
        onHome={leave(goHome)}
        onWatch={leave(goWatch)}
        onNews={leave(goNews)}
      />
    );
  };
  const padTriggers = useSame({
    add: glyphFor(input, 'volumeDown')?.text ?? 'LT',
    clear: glyphFor(input, 'volumeUp')?.text ?? 'RT',
  });

  return (
    <div
      className={`app${rm ? ' rm' : ''}${railShown ? '' : ' rail-off'}${
        screen === 'watch' && !liveBanner ? ' ticker-off' : ''
      }${input.active === 'pad' ? ' nav-pad' : ''}${hintsOn ? ' hints-on' : ''}`}
      data-theme="floodlight"
      data-screen={screen}
      data-fullscreen={gameFullscreen ? '1' : undefined}
      data-app-fullscreen={appFullscreen ? '1' : undefined}
    >
      <Bar {...topBar} />
      {(screen !== 'watch' || liveBanner) && (
        <Ticker games={ticker} featuredGame={featuredTile?.gameId ?? null} reducedMotion={rm} />
      )}
      {screen === 'feeds' ? (
        <FeedsPage
          bridge={bridge}
          settings={settings}
          now={snap?.now ?? 0}
          newsRev={snap?.newsRev}
          onChange={(s) => {
            settingsRef.current = s;
            setSettings(s);
          }}
          onBack={() => setScreen('news')}
        />
      ) : screen === 'news' ? (
        <NewsScreen
          bridge={bridge}
          now={snap?.now ?? 0}
          newsRev={snap?.newsRev}
          filters={newsFilters}
          onFilters={setNewsFilters}
          feeds={settings.newsFeeds}
          favorites={settings.favoriteTeams}
          games={games}
          onOpen={setSummaryId}
          onManage={() => setScreen('feeds')}
        />
      ) : screen === 'home' && snap ? (
        <LivePage
          games={games}
          now={now}
          scores={snap.scores}
          open={openTiles}
          mode={snap.mode}
          favorites={settingsReady ? settings.favoriteTeams : NO_TEAMS}
          pendingId={pendingId}
          channels={channels}
          onPlay={(list) => void play(list)}
          onWatchChannel={(ch) => void watchChannel(ch)}
          channelInGrid={channelInGrid}
          onToggleChannel={toggleChannel}
          startAdds={startAdds}
          follow={follow}
          onFollow={(scope) => {
            follow.start(scope);
            setScreen('watch');
          }}
          onToggleTeam={
            settingsReady
              ? (team: FavoriteTeam) => {
                  const cur = settingsRef.current.favoriteTeams;
                  const has = cur.some(
                    (t) => favoriteKey(t.sport, t.id) === favoriteKey(team.sport, team.id),
                  );
                  if (!has && cur.length >= 40) {
                    toast('You can star up to 40 teams');
                    return;
                  }
                  const favoriteTeams = has
                    ? cur.filter((t) => favoriteKey(t.sport, t.id) !== favoriteKey(team.sport, team.id))
                    : [...cur, team];
                  const next = { ...settingsRef.current, favoriteTeams };
                  settingsRef.current = next;
                  setSettings(next);
                  void bridge
                    .saveSettings({ favoriteTeams })
                    .then((saved) => {
                      settingsRef.current = saved;
                      setSettings(saved);
                    })
                    .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
                }
              : undefined
          }
          onWatch={() => setScreen('watch')}
          onSheetChange={setLiveSheet}
          pageBar={pageBar}
          news={snap.news}
          newsAt={newsAt}
          newsOnLive={settings.newsOnLive}
          dynamicBackground={settings.dynamicBackground}
          triggers={input.active === 'pad' ? padTriggers : null}
          bridge={bridge}
          detailRev={snap.detailRev ?? 0}
          onOpenNews={setSummaryId}
          onAllNews={() => setScreen('news')}
          clips={snap.clips}
          clipStrip={clipStrip({
            clips: snap.clips,
            mode: snap.mode,
            sources: settings.clipSources,
          })}
          onPlayClip={(id) => setClip({ clips: snap.clips, id })}
          onClipSettings={openClipSettings}
          moments={moments}
          momentActions={momentActions}
          onMoments={openMoments}
          daySummary={daySummary}
          brackets={brackets}
          onBracket={openBracket}
          onPlayoffs={openPlayoffs}
        />
      ) : snap ? (
        <Stage
          tiles={snap.tiles}
          games={games}
          featured={snap.featured}
          caption={snap.caption}
          dwell={snap.dwell}
          reducedMotion={rm}
          useMpvForTuners={settings.useMpvForTuners}
          breakCheckMs={settings.breakCheckMs}
          layout={layout}
          layoutAuto={layoutAuto}
          deck={deck}
          pageHidden={life.pageHidden}
          away={away}
          systemText={settings.systemText}
          epoch={life.epoch}
          autoStyle={snap.autoStyle}
          autoOn={snap.autoOn}
          now={snap.now}
          news={snap.news}
          newsFill={settings.newsFillTiles}
          onOpenNews={setSummaryId}
          board={board}
          onHome={() => setScreen('home')}
          onDaySummary={daySummary ? openMoments : undefined}
          audioTile={snap.audioTile}
          masterVolume={settings.masterVolume}
          masterMuted={settings.masterMuted || clip != null}
          quality={quality}
          captions={cc}
          popOut={popOut}
          controlsUp={dock.up}
          swap={swap}
          onSwapClose={() => setSwap(null)}
          onSwap={openSwap}
          onOpenGame={(gameId, tile, final) => tileFinding.during(tile, openGame(gameId, tile, final))}
          finding={tileFinding.finding}
          onMakeMain={makeMain}
          onVisible={(v) => (visibleRef.current = v)}
          controls={
            <>
              <ControlBar {...dockProps} />
              <ControlStrip {...dockProps} />
            </>
          }
          onPin={(tile) => void send({ type: 'toggle_pin', tile })}
          onFeature={(tile) => {
            setSelected(tile);
            void send({ type: 'feature', tile });
          }}
          onBack={(tile) => void send({ type: 'its_back', tile })}
          onNotBreak={(tile) => void send({ type: 'not_a_break', tile })}
          onResetScorebug={(tile) => void send({ type: 'reset_scorebug', tile })}
          onToggleCommercials={(tile, on) => void send({ type: 'set_commercials', tile, on })}
          onFindAnother={(tile) => {
            toast('Finding another stream');
            void tileFinding.during(tile, bridge.findAnother(tile), FOUND_LINGER_MS).then(
              () => toast('Found another stream'),
              (e) => toast(e instanceof Error ? e.message : String(e)),
            );
          }}
          onOpenProvider={(tile, url) =>
            void bridge
              .openProviderWindow(tile, url)
              .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)))
          }
          onFocusTile={(t) => {
            focused.current = t;
            setSelected(t);
          }}
          onOpenSources={openSources}
          onFrame={onFrame}
          onToggleMute={(tile) => {
            if (snap.directorOn) return;
            const audible = snap.tiles.some((t) => t.index === tile && t.audible);
            if (audible) void send({ type: 'clear_audio' });
            else giveAudio(tile);
          }}
          onRemove={removeWithToast}
          onKeep={(tile) => void keepWatching(tile)}
          onStreamFrozen={(tile) => void switchFrozen(tile)}
          onPlaybackFailed={(tile, frozen) => {
            const shown = () => tileShown(snapRef.current, tile);
            const gameId = shown()?.gameId;
            const game = snapRef.current?.games.find((g) => g.id === gameId);
            return fallbackFailedStream(bridge, tile, shown, game && gameFindQuery(game)).then(
              () => {
                toast(STREAM_FALLBACK_TEXT.switching);
              },
              (e: unknown) => {
                if (!frozen && !isTileChanged(e))
                  toast(e instanceof Error ? e.message : STREAM_FALLBACK_TEXT.none);
                return Promise.reject(e instanceof Error ? e : new Error(STREAM_FALLBACK_TEXT.none));
              },
            );
          }}
        />
      ) : (
        <main id="stage" className="stagew stage" aria-label="Multiview grid" aria-busy="true" tabIndex={-1}>
          <div className="tile empty" style={{ gridArea: '1 / 1 / 4 / 5' }}>
            Starting…
          </div>
        </main>
      )}
      {railShown && (
        <SidePanel
          now={newsAt}
          scores={snap?.scores ?? NO_SCORES}
          featured={snap?.featured ?? null}
          lookahead={settings.directorLookahead}
          news={snap?.news ?? NO_NEWS}
          tiles={snap?.tiles ?? NO_TILES}
          games={games}
          list={
            listInPanel && (
              <FollowPanel
                follow={follow}
                open={pickingInPanel}
                onMenu={(on) => openMenu(on ? 'follow' : null)}
                onPick={pickList}
              />
            )
          }
          moments={moments}
          momentActions={momentActions}
          onMoments={openMoments}
          daySummary={daySummary != null}
          onShow={(tile) => {
            void send({ type: 'feature', tile });
            setScreen('watch');
          }}
          onRemove={removeTile}
          onOpen={setSummaryId}
        />
      )}
      {hintsOn && (
        <ControllerHints
          input={input}
          deck={deck}
          screen={screen}
          settingsOpen={panel != null}
          setupStep={setupStep}
          adjusting={adjusting}
          muted={settings.masterMuted}
        />
      )}
      <Toasts items={toasts} ready={snap != null} />
      {snap?.dataStatus && !connectQuiet.hidden(snap.dataStatus.kind) && (
        <FeedStatus
          status={snap.dataStatus}
          onRetry={() => {
            if (snap.dataStatus?.kind === 'offline') connectQuiet.dismiss();
            void bridge.retryData().catch((e) => toast(e instanceof Error ? e.message : String(e)));
          }}
          onSettings={openSettings}
        />
      )}
      {appUpdate.bannerVisible && appUpdate.availableUpdate && (
        <AppUpdateBanner update={appUpdate.availableUpdate} onDismiss={appUpdate.dismissBanner} />
      )}
      {summaryId && (
        <NewsSummary
          id={summaryId}
          bridge={bridge}
          games={snap?.games}
          now={Date.now()}
          onClose={() => setSummaryId(null)}
          onWatch={(gameId) => {
            setSummaryId(null);
            const replacing = snap?.featured ?? 0;
            void openGame(gameId, replacing, false);
          }}
          openNews={(id) => {
            void bridge.openNews(id);
          }}
        />
      )}
      {momentsOpen && snap && (
        <MomentsDialog
          moments={moments}
          summary={daySummary}
          now={snap.now}
          actions={momentActions}
          onClose={closeMoments}
        />
      )}
      {bracket && snap && (
        <BracketPage
          bracket={brackets.find((b) => b.id === bracket.id)}
          from={bracket.from}
          now={now}
          actions={bracketActions}
          status={snap.dataStatus}
          bar={playsBar}
          onClose={() => setBracket(null)}
        />
      )}
      {playoffs && snap && (
        <BracketPage
          bracket={playoffs.bracket}
          playoffs={{ ...playoffs, onSport: openPlayoffs, onRetry: () => openPlayoffs(playoffs.sport) }}
          now={now}
          actions={bracketActions}
          status={snap.dataStatus}
          bar={playsBar}
          onClose={() => setPlayoffsSport(null)}
        />
      )}
      {playsGame && snap && (
        <GameSheet
          key={playsGame.id}
          game={playsGame}
          atPlays={!atBracket}
          backText={atBracket ? BRACKET_TEXT.back : MOMENTS_TEXT.back}
          layer={BACK.overlay}
          watching={playsOpen}
          pending={pendingId === playsGame.id}
          channel={channels.find((ch) => playsGame.broadcasts?.includes(ch.name)) ?? null}
          pinned={false}
          onPin={null}
          onBracket={playsBracket ? () => openBracket(playsBracket.id, playsGame.id) : null}
          atStart={atBracket ? (startAdds?.option(playsGame, playsOpen) ?? null) : null}
          atStartNote={atBracket && !playsOpen ? (startAdds?.note(playsGame.id) ?? null) : null}
          scores={snap.scores}
          bridge={bridge}
          detailRev={snap.detailRev ?? 0}
          headlines={snap.news}
          favorites={settings.favoriteTeams}
          now={now}
          dynamicBackground={settings.dynamicBackground}
          bar={playsBar}
          onClose={() => setPlaysOf(null)}
          onPlay={showMoment}
          onGoWatch={() => showMoment(playsGame)}
        />
      )}
      {clip && snap && (
        <ClipPlayer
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
      {setupStep != null && (
        <Setup
          bridge={bridge}
          settings={settings}
          games={games}
          step={setupStep}
          input={input}
          display={display}
          layout={layoutPref}
          directorOn={snap?.directorOn ?? true}
          sources={sourceCount}
          lastPress={padPress}
          onStep={(n) => setSetupStep(clampStep(n))}
          onChange={(s) => {
            settingsRef.current = s;
            setSettings(s);
          }}
          onLayout={(id) => {
            setLayoutPref(id);
            savePref('endzone.layout', id);
          }}
          onDirector={(on) => void send({ type: 'set_director', on })}
          onSources={setSourceCount}
          onSkip={(demo) => endSetup(demo ? { dataAdapter: 'demo' } : {})}
          onFinish={(to) => {
            endSetup();
            setScreen(to);
          }}
        />
      )}
      {panel === 'settings' && (
        <SettingsPanel
          bridge={bridge}
          settings={settings}
          games={games}
          tiles={snap?.tiles ?? []}
          snapshot={snap}
          reducedMotion={rm}
          initialTab={settingsTab}
          onChange={(s) => {
            settingsRef.current = s;
            setSettings(s);
          }}
          onClose={closeSettings}
          onManageFeeds={() => {
            setPanel(null);
            setScreen('feeds');
          }}
          onNudgeDelay={(tile, delta) => void send({ type: 'nudge_delay', tile, delta_ms: delta })}
          onFollowPicture={(tile, follow) => void send({ type: 'set_delay_follow', tile, on: follow })}
          appUpdate={appUpdate}
          titlebar={titlebar}
          maximized={chrome.maximized}
          windowFocused={chrome.focused}
          onMinimize={chrome.minimize}
          onToggleMaximize={chrome.toggleMaximize}
          onWindowClose={chrome.close}
          onRunSetup={() => {
            // Run setup again: from step 1, with every current choice kept. A press from a
            // previous step 8 must not still be sitting in the try box.
            setPadPress(null);
            setPanel(null);
            setSetupStep(1);
          }}
        />
      )}
      {sheet && <ShortcutsSheet onClose={() => setSheet(false)} />}
      {wipeKey > 0 && <Wipe key={wipeKey} />}
    </div>
  );
}
