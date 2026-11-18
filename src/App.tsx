import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createBridge, DEFAULT_SETTINGS, type Bridge } from './bridge';
import { Home } from './components/Home';
import { Rail } from './components/Rail';
import { SettingsPanel } from './components/SettingsPanel';
import { SourcesPanel } from './components/SourcesPanel';
import { Stage } from './components/Stage';
import { Ticker } from './components/Ticker';
import { Toasts, type ToastItem } from './components/Toasts';
import { TopBar } from './components/TopBar';
import { Wipe } from './components/Wipe';
import { setReducedMotion } from './players/demoField';
import type { CapturedFrame } from './players';
import { showsOnHome } from './lib/boards';
import { matchup } from './lib/format';
import { favoriteKey, type FavoriteTeam } from './lib/favorites';
import { breakNotice } from './lib/recommend';
import type { Command, GameView, Settings, UiSnapshot } from './types';

function usePrefersReducedMotion(): boolean {
  const query =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const forced = typeof location !== 'undefined' && new URLSearchParams(location.search).get('rm') === '1';
  const [rm, setRm] = useState<boolean>(forced || !!query?.matches);
  useEffect(() => {
    if (!query || forced) return;
    const on = () => setRm(query.matches);
    query.addEventListener?.('change', on);
    return () => query.removeEventListener?.('change', on);
  }, [query, forced]);
  return rm;
}

/** Wipe timing (mockup: 0.62 s shard pass, screen swaps at 0.3 s, gone by 0.72 s). */
const WIPE_MID_MS = 300;
const WIPE_MS = 720;

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function App({ bridge: injected }: { bridge?: Bridge }) {
  const bridge = useMemo(() => injected ?? createBridge(), [injected]);
  const [snap, setSnap] = useState<UiSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [sourceCount, setSourceCount] = useState(0);
  const [panel, setPanel] = useState<'sources' | 'settings' | null>(null);
  const [screen, setScreen] = useState<'home' | 'watch'>('watch');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(() => {
    try {
      return localStorage.getItem('endzone.rail') !== '0';
    } catch {
      return true;
    }
  });
  const landed = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [settingsReady, setSettingsReady] = useState(false);
  const [localToasts, setLocalToasts] = useState<ToastItem[]>([]);
  const focused = useRef<number | null>(null);
  const toastSeq = useRef(0);
  const rm = usePrefersReducedMotion();
  // ON NOW rolls in on the first Home render of the session only.
  const [titlePlayed, setTitlePlayed] = useState(false);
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
  const openSettings = useCallback(() => throughWipe(() => setPanel('settings')), [throughWipe]);
  // Esc or "← On now" closes Settings; focus goes back to the gear that opened it.
  const closeSettings = useCallback(
    () =>
      throughWipe(() => {
        setPanel(null);
        window.setTimeout(() => document.getElementById('open-settings')?.focus(), 0);
      }),
    [throughWipe],
  );

  useEffect(() => setReducedMotion(rm), [rm]);
  useEffect(() => {
    try {
      localStorage.setItem('endzone.rail', railOpen ? '1' : '0');
    } catch {
      // The layout still follows the button for this session.
    }
  }, [railOpen]);
  useEffect(() => bridge.subscribe(setSnap), [bridge]);
  useEffect(() => {
    if (!snap || landed.current) return;
    landed.current = true;
    if (snap.mode === 'live') setScreen('home');
  }, [snap]);
  useEffect(() => {
    let stop = false;
    const pull = () => {
      void bridge.listSources().then((s) => {
        if (stop) return;
        setSourceCount(s.sources.length);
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
    (tile: number, frame: CapturedFrame) => {
      void bridge
        .command({
          type: 'observe_frame',
          tile,
          width: frame.width,
          height: frame.height,
          gray: frame.gray,
          ocr: frame.ocr ?? null,
        })
        .catch(() => undefined);
    },
    [bridge],
  );

  const focusedTile = useCallback((): number | null => {
    const el = document.activeElement as HTMLElement | null;
    const d = el?.closest?.('[data-tile]')?.getAttribute('data-tile');
    return d != null ? Number(d) : focused.current;
  }, []);

  // Keyboard map (NOTES "Accessibility"): 1–8 focus, Enter/Space pin (on the tile), Esc unpin,
  // B it's back, N not a break, D director, A audio-follow, S sources.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (panel || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      if (/^[1-8]$/.test(e.key)) {
        const el = document.querySelector<HTMLElement>(`[data-tile="${Number(e.key) - 1}"]`);
        if (el) {
          e.preventDefault();
          el.focus();
        }
        return;
      }
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        if (snap?.pinned != null) void send({ type: 'unpin' });
        return;
      }
      if (k === 'd' && snap) void send({ type: 'set_director', on: !snap.directorOn });
      else if (k === 'a' && snap) void send({ type: 'set_audio_follow', on: !snap.audioFollow });
      else if (k === 's') setPanel('sources');
      else if (k === 'b' || k === 'n') {
        const t = focusedTile();
        if (t == null) toast('Focus a tile first (1–8)');
        else void send({ type: k === 'b' ? 'its_back' : 'not_a_break', tile: t });
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, snap, send, toast, focusedTile]);

  const snapRef = useRef(snap);
  snapRef.current = snap;
  const findingRef = useRef(false);
  const queued = useRef<GameView[][]>([]);
  const play = useCallback(
    async (list: GameView[]) => {
      if (list.length === 0) return;
      if (findingRef.current) {
        queued.current.push(list);
        return;
      }
      findingRef.current = true;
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
              const tile = await bridge.watchGame(g.id);
              const mapped = await bridge.command({ type: 'map_tile', tile, game_id: g.id });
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
          }
          batch = queued.current.shift();
        }
      } finally {
        findingRef.current = false;
        setPendingId(null);
      }
    },
    [bridge, send, toast],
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

  const games = snap?.games ?? [];
  const featuredTile = snap?.tiles.find((t) => t.index === snap.featured);
  const pinnedTile = snap?.tiles.find((t) => t.index === snap.pinned);
  const pinnedGame = games.find((g) => g.id === pinnedTile?.gameId);
  const toasts: ToastItem[] = [
    ...localToasts,
    ...(snap?.toasts ?? []).map((t) => ({ id: `e-${t.id}`, text: t.text })),
  ];

  return (
    <div
      className={`app${rm ? ' rm' : ''}${settings.spoilerFree ? ' spoiler-free' : ''}${railOpen ? '' : ' rail-off'}`}
      data-theme="floodlight"
    >
      <a className="skip" href="#stage">
        Skip to games
      </a>
      <TopBar
        mode={snap?.mode ?? 'demo'}
        directorOn={snap?.directorOn ?? true}
        audioFollow={snap?.audioFollow ?? true}
        pinnedLabel={pinnedGame ? matchup(pinnedGame) : null}
        sourceCount={sourceCount}
        dataStatus={snap?.dataStatus ?? null}
        onRetryData={() =>
          void bridge.retryData().catch((e) => toast(e instanceof Error ? e.message : String(e)))
        }
        onDirector={() => snap && void send({ type: 'set_director', on: !snap.directorOn })}
        onAudio={() => snap && void send({ type: 'set_audio_follow', on: !snap.audioFollow })}
        onSources={() => setPanel('sources')}
        onSettings={openSettings}
        onHome={() => setScreen('home')}
        onWatch={() => setScreen('watch')}
        home={screen === 'home'}
        railOpen={railOpen}
        onToggleRail={() => setRailOpen((on) => !on)}
      />
      <Ticker games={games.filter(showsOnHome)} featuredGame={featuredTile?.gameId ?? null} />
      {screen === 'home' && snap ? (
        <Home
          games={games}
          open={snap.tiles
            .filter((t) => t.source)
            .map((t) => ({
              index: t.index,
              gameId: t.gameId,
              sourceId: t.source?.id ?? null,
              label: t.source?.label ?? null,
              featured: t.index === snap.featured,
              audible: t.audible,
              inBreak: t.brk.muted || ['break', 'halftime', 'intermission', 'delay'].includes(t.brk.state),
            }))}
          adapter={settings.dataAdapter}
          mode={snap.mode}
          spoilerFree={settings.spoilerFree}
          animateTitle={!titlePlayed && !rm}
          onTitlePlayed={() => setTitlePlayed(true)}
          favorites={settingsReady ? settings.favoriteTeams : []}
          pendingId={pendingId}
          onPlay={(list) => void play(list)}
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
                    .then(setSettings)
                    .catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
                }
              : undefined
          }
          onWatch={() => setScreen('watch')}
        />
      ) : snap ? (
        <Stage
          tiles={snap.tiles}
          games={games}
          featured={snap.featured}
          caption={snap.caption}
          dwell={snap.dwell}
          presentation={settings.breakPresentation}
          reducedMotion={rm}
          useMpvForTuners={settings.useMpvForTuners}
          spoilerFree={settings.spoilerFree}
          onPin={(tile) => void send({ type: 'toggle_pin', tile })}
          onFeature={(tile) => void send({ type: 'feature', tile })}
          onBack={(tile) => void send({ type: 'its_back', tile })}
          onNotBreak={(tile) => void send({ type: 'not_a_break', tile })}
          onOpenProvider={(tile, url) =>
            void bridge.openProviderWindow(tile, url).catch((e) => toast(String(e)))
          }
          onFocusTile={(t) => (focused.current = t)}
          onOpenSources={() => setPanel('sources')}
          onFrame={onFrame}
          onToggleMute={(tile) => {
            const audible = snap.tiles.some((t) => t.index === tile && t.audible);
            if (audible) void send({ type: 'clear_audio' });
            else void send({ type: 'set_audio_tile', tile });
          }}
          onRemove={removeTile}
          onKeep={(tile) => void send({ type: 'keep_stream', tile })}
          onPlaybackFailed={(tile) => {
            void bridge
              .tryMirror(tile)
              .then(() => toast('Trying another stream'))
              .catch((e) => toast(e instanceof Error ? e.message : 'No other stream for this game'));
          }}
        />
      ) : (
        <main id="stage" className="stage" aria-label="Multiview grid" aria-busy="true" tabIndex={-1}>
          <div className="tile empty" style={{ gridArea: '1 / 1 / 4 / 5' }}>
            Starting…
          </div>
        </main>
      )}
      {railOpen && (
        <Rail
          now={snap?.now ?? 0}
          leverage={snap?.leverage ?? []}
          featured={snap?.featured ?? null}
          minDwellS={settings.minDwellS}
          redZoneLock={settings.redZoneLock}
          news={snap?.news ?? []}
          tiles={snap?.tiles ?? []}
          games={games}
          onShow={(tile) => {
            void send({ type: 'feature', tile });
            setScreen('watch');
          }}
          onRemove={removeTile}
          onOpen={(url) => void bridge.openExternal(url)}
        />
      )}
      <footer className="note">
        <span className="ph">
          {snap?.mode === 'live'
            ? 'Live data · streams you added'
            : 'Placeholder data — fictional schools, scores & simulated video'}
        </span>
        <span className="keys">
          <kbd>1</kbd>–<kbd>8</kbd> focus · <kbd>Enter</kbd> pin · <kbd>Esc</kbd> unpin · <kbd>B</kbd> it’s
          back · <kbd>N</kbd> not a break · <kbd>D</kbd> director · <kbd>A</kbd> audio · <kbd>S</kbd> sources
        </span>
      </footer>
      <Toasts items={toasts} ready={snap != null} />
      {panel === 'sources' && (
        <SourcesPanel
          bridge={bridge}
          mode={snap?.mode ?? 'demo'}
          tiles={snap?.tiles ?? []}
          games={games}
          onClose={() => setPanel(null)}
          onNudgeDelay={(tile, delta) => void send({ type: 'nudge_delay', tile, delta_ms: delta })}
          onFollowPicture={(tile, follow) => void send({ type: 'set_delay_follow', tile, on: follow })}
          onSourcesChanged={(s) => setSourceCount(s.sources.length)}
        />
      )}
      {panel === 'settings' && (
        <SettingsPanel
          bridge={bridge}
          settings={settings}
          games={games}
          tiles={snap?.tiles ?? []}
          reducedMotion={rm}
          onChange={setSettings}
          onClose={closeSettings}
          onNudgeDelay={(tile, delta) => void send({ type: 'nudge_delay', tile, delta_ms: delta })}
          onFollowPicture={(tile, follow) => void send({ type: 'set_delay_follow', tile, on: follow })}
        />
      )}
      {wipeKey > 0 && <Wipe key={wipeKey} />}
    </div>
  );
}
