import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createBridge, DEFAULT_SETTINGS, type Bridge } from './bridge';
import { ClipStrip } from './components/ClipStrip';
import { Rail } from './components/Rail';
import { SettingsPanel } from './components/SettingsPanel';
import { SourcesPanel } from './components/SourcesPanel';
import { Stage } from './components/Stage';
import { Ticker } from './components/Ticker';
import { Toasts, type ToastItem } from './components/Toasts';
import { TopBar } from './components/TopBar';
import { setReducedMotion } from './players/demoField';
import { matchup } from './lib/format';
import type { Command, Settings, UiSnapshot } from './types';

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

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function App({ bridge: injected }: { bridge?: Bridge }) {
  const bridge = useMemo(() => injected ?? createBridge(), [injected]);
  const [snap, setSnap] = useState<UiSnapshot | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [sourceCount, setSourceCount] = useState(0);
  const [panel, setPanel] = useState<'sources' | 'settings' | null>(null);
  const [localToasts, setLocalToasts] = useState<ToastItem[]>([]);
  const focused = useRef<number | null>(null);
  const toastSeq = useRef(0);
  const rm = usePrefersReducedMotion();

  useEffect(() => setReducedMotion(rm), [rm]);
  useEffect(() => bridge.subscribe(setSnap), [bridge]);
  useEffect(() => {
    void bridge.getSettings().then(setSettings);
    void bridge.listSources().then((s) => setSourceCount(s.sources.length));
  }, [bridge]);

  const toast = useCallback((text: string) => {
    toastSeq.current += 1;
    const id = `local-${toastSeq.current}`;
    setLocalToasts((t) => [{ id, text }, ...t].slice(0, 5));
  }, []);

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
      className={`app${rm ? ' rm' : ''}${settings.spoilerFree ? ' spoiler-free' : ''}`}
      data-theme="control-room"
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
        onSettings={() => setPanel('settings')}
      />
      <Ticker games={games} featuredGame={featuredTile?.gameId ?? null} />
      {snap ? (
        <Stage
          tiles={snap.tiles}
          games={games}
          featured={snap.featured}
          caption={snap.caption}
          dwell={snap.dwell}
          presentation={settings.breakPresentation}
          reducedMotion={rm}
          useMpvForTuners={settings.useMpvForTuners}
          onPin={(tile) => void send({ type: 'toggle_pin', tile })}
          onBack={(tile) => void send({ type: 'its_back', tile })}
          onNotBreak={(tile) => void send({ type: 'not_a_break', tile })}
          onOpenProvider={(tile, url) =>
            void bridge.openProviderWindow(tile, url).catch((e) => toast(String(e)))
          }
          onFocusTile={(t) => (focused.current = t)}
          onOpenSources={() => setPanel('sources')}
        />
      ) : (
        <main id="stage" className="stage" aria-label="Multiview grid" aria-busy="true" tabIndex={-1}>
          <div className="tile empty" style={{ gridArea: '1 / 1 / 4 / 5' }}>
            Starting…
          </div>
        </main>
      )}
      <Rail
        now={snap?.now ?? 0}
        leverage={snap?.leverage ?? []}
        featured={snap?.featured ?? null}
        minDwellS={settings.minDwellS}
        redZoneLock={settings.redZoneLock}
        news={snap?.news ?? []}
        onOpen={(url) => void bridge.openExternal(url)}
      />
      <ClipStrip
        clips={snap?.clips ?? []}
        games={games}
        onOpen={(url) => void bridge.openExternal(url)}
        onToast={toast}
      />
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
          onSourcesChanged={(s) => setSourceCount(s.sources.length)}
        />
      )}
      {panel === 'settings' && (
        <SettingsPanel
          bridge={bridge}
          settings={settings}
          onChange={setSettings}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}
