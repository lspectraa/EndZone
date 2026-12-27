import { useCallback, useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { BACK, useBackLayer } from '../../lib/backStack';
import type { Bridge } from '../../bridge';
import type {
  AddonInfo,
  ChannelView,
  DetectedKind,
  EntryKind,
  EntryStatus,
  FoundStream,
  GameView,
  SourceEntry,
  SourcePreview,
  SourcesState,
  TestVerdict,
} from '../../types';
import { ChevronIcon, CloseIcon, EyeIcon, PlugIcon, RefreshIcon } from '../icons';
import { gameName } from '../../lib/format';
import { checkedAgo, sourcesSummary } from '../../lib/sourcesText';
import { bindSourceEntries, clearFailedForSource } from '../../lib/failedSources';
import { Box, SectionHead } from './parts';

/**
 * Settings › Sources: one ranked list of what the user added (playlists, add-ons, stream links,
 * an antenna tuner). The order is the order EndZone tries them when a stream fails. Adding only
 * saves; watching a game happens on Live. The decisions live in the Rust core
 * (`sources/entries.rs`, `sources/detect.rs`); this only shows them.
 */

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const ADD_ONLY_SAVES = 'Add only saves. Nothing starts playing.';

const KIND_TITLE: Record<DetectedKind, string> = {
  m3u_text: 'It’s a playlist',
  playlist_url: 'It’s a playlist link',
  addon: 'It’s an add-on',
  stream_link: 'It’s a stream link',
  tuner: 'It’s an antenna tuner',
  unknown: 'We couldn’t tell what this is',
};

const PICK: [DetectedKind, string][] = [
  ['playlist_url', 'Playlist link'],
  ['addon', 'Add-on'],
  ['stream_link', 'Stream link'],
  ['tuner', 'Antenna tuner'],
];

const STATUS_LABEL: Record<EntryStatus, string> = {
  working: 'Working',
  failing: 'Failing',
  needs_setup: 'Needs set-up',
  paused: 'Paused',
  unchecked: 'Not checked yet',
};

function KindIcon({ kind }: { kind: EntryKind }) {
  switch (kind) {
    case 'playlist':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h12M4 11h12M4 16h7M15 14l5 3-5 3z" />
        </svg>
      );
    case 'addon':
      return <PlugIcon />;
    case 'stream_link':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 12h4l2-5 4 10 2-5h6" />
        </svg>
      );
    case 'tuner':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 12v9M8 21h8M7 8a7 7 0 0 1 10 0M4.5 5a11 11 0 0 1 15 0" />
          <circle cx="12" cy="11" r="1.5" />
        </svg>
      );
  }
}

function StatusLine({
  e,
  checking,
  now,
  action,
}: {
  e: SourceEntry;
  checking: boolean;
  now: number;
  /** "Fix" / "Set up" next to the label in the list, so every row's columns line up. */
  action?: ReactNode;
}) {
  const status: EntryStatus | 'checking' = checking ? 'checking' : e.status;
  const sub = checking
    ? 'one request, then done'
    : e.status === 'paused'
      ? 'turned off'
      : e.status === 'needs_setup'
        ? 'finish set-up to use it'
        : e.status === 'failing' && e.reason
          ? e.reason
          : checkedAgo(e.lastChecked, now);
  return (
    <div className={`src-status st-${status}`}>
      <b>
        <i aria-hidden="true" />
        {status === 'checking' ? 'Checking…' : STATUS_LABEL[status]}
        {status !== 'checking' && action}
      </b>
      <small title={sub}>{sub}</small>
    </div>
  );
}

function Switch({
  on,
  label,
  onChange,
  disabled,
}: {
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="src-sw"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

type View = { kind: 'list' } | { kind: 'manage'; id: string } | { kind: 'find' };

interface Props {
  bridge: Bridge;
  total: number;
  games?: GameView[];
  /** Jump to Settings › Stream delay (the per-tile delay lives there). */
  onOpenDelay?: () => void;
  /** Report the menu summary ("4 · 1 failing"). */
  onSummary?: (s: string) => void;
  /** Clock for "checked N min ago" and the Undo countdown (tests inject one). */
  now?: () => number;
}

export function SourcesSection({ bridge, total, games = [], onOpenDelay, onSummary, now = Date.now }: Props) {
  const [state, setState] = useState<SourcesState | null>(null);
  const [view, setView] = useState<View>({ kind: 'list' });
  useBackLayer(view.kind !== 'list', () => setView({ kind: 'list' }), BACK.sourceView);
  const [err, setErr] = useState<string | null>(null);
  const [checking, setChecking] = useState<Set<string>>(new Set());
  const [loadingLine, setLoadingLine] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const update = useCallback((s: SourcesState) => setState(s), []);
  useEffect(() => {
    let live = true;
    void bridge
      .listSources()
      .then((s) => live && setState(s))
      .catch((e: unknown) => live && setErr(errText(e)));
    return () => {
      live = false;
    };
  }, [bridge]);

  const entries = useMemo(() => state?.entries ?? [], [state]);
  const pending = state?.pending ?? [];
  const failing = entries.filter((e) => e.status === 'failing');
  useEffect(() => {
    if (state) onSummary?.(sourcesSummary(entries));
  }, [state, entries, onSummary]);

  const t = now();
  const liveUndo = pending.filter((p) => p.expiresAt > t);
  void tick;
  // The Undo toast counts down; when it runs out the removal is final. The clock stops with
  // the last live toast; `pending` itself is only refreshed by the next command (Dec 8 E10).
  useEffect(() => {
    if (liveUndo.length === 0) return;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [liveUndo.length]);

  const run = async (f: () => Promise<SourcesState | void>) => {
    setErr(null);
    try {
      const s = await f();
      if (s) update(s);
    } catch (e) {
      setErr(errText(e));
    }
  };

  const checkNow = async (ids: string[] | null) => {
    const list = ids ?? entries.filter((e) => e.enabled).map((e) => e.id);
    setChecking(new Set(list));
    setLoadingLine(list.length > 1 ? `Checking ${list.length} sources… you can keep using Settings` : null);
    setErr(null);
    try {
      const s = await bridge.checkSource(ids ? (list[0] ?? null) : null);
      if (s) {
        update(s);
        // A source that passes Check is no longer treated as failed for games on the slate (ez-061).
        for (const e of s.entries ?? []) {
          if (!list.includes(e.id) || e.status !== 'working') continue;
          let channelIds: string[] = [];
          let channelHosts: string[] = [];
          try {
            const channels = await bridge.listChannels(e.id);
            channelIds = channels.map((c) => c.id);
            channelHosts = channels.map((c) => c.host).filter((h) => h.length > 0);
            bindSourceEntries(e.id, channelIds);
          } catch {
            // Channel list is extra matching; the entry id and host still clear what they can.
          }
          clearFailedForSource({
            id: e.id,
            address: e.address,
            host: e.host,
            channelIds,
            channelHosts,
          });
        }
      }
    } catch (e) {
      setErr(errText(e));
    }
    setChecking(new Set());
    setLoadingLine(null);
  };

  const refresh = async (id: string) => {
    setChecking(new Set([id]));
    setLoadingLine('Refreshing 1 source… you can keep using Settings');
    await run(() => bridge.refreshSource(id));
    setChecking(new Set());
    setLoadingLine(null);
  };

  const remove = (id: string) => {
    void run(() => bridge.removeSourceEntry(id));
    setView({ kind: 'list' });
  };

  const managed = view.kind === 'manage' ? entries.find((e) => e.id === view.id) : undefined;
  const sub =
    view.kind === 'find'
      ? 'Search every source for a team or game, test a stream, and pin the one you prefer.'
      : 'Playlists, add-ons and stream links, in the order EndZone tries them. Add one, check one, or switch one off.';

  return (
    <>
      <SectionHead id="src" n="02" title="Sources" total={total}>
        {sub}
      </SectionHead>
      <div className="src-sec">
        {state == null ? (
          <p className="hint" role="status">
            Loading your sources…
          </p>
        ) : view.kind === 'find' ? (
          <FindStreams
            bridge={bridge}
            games={games}
            state={state}
            onBack={() => setView({ kind: 'list' })}
            onState={update}
            onError={setErr}
          />
        ) : managed ? (
          <Manage
            bridge={bridge}
            entry={managed}
            count={entries.length}
            checking={checking.has(managed.id)}
            now={t}
            onBack={() => setView({ kind: 'list' })}
            onState={update}
            onError={setErr}
            onRemove={() => remove(managed.id)}
            onCheck={() => void checkNow([managed.id])}
            onRefresh={() => void refresh(managed.id)}
          />
        ) : (
          <>
            {failing[0] && (
              <div className="src-banner" role="status">
                <i aria-hidden="true" />
                <p>
                  <b>
                    {failing.length > 1
                      ? `${failing[0].name} and ${failing.length - 1} more aren’t working.`
                      : `${failing[0].name} isn’t working.`}
                  </b>{' '}
                  {failing[0].reason}
                </p>
                <button
                  type="button"
                  className="fbtn sm"
                  onClick={() => setView({ kind: 'manage', id: failing[0]!.id })}
                >
                  Fix it
                </button>
              </div>
            )}
            <AddBox bridge={bridge} empty={entries.length === 0} onSaved={update} />
            {entries.length > 0 && (
              <SourceList
                entries={entries}
                checking={checking}
                now={t}
                onFind={() => setView({ kind: 'find' })}
                onManage={(id) => setView({ kind: 'manage', id })}
                onEnable={(id, on) => void run(() => bridge.editSource(id, { type: 'enable', on }))}
                onMove={(id, to) => void run(() => bridge.editSource(id, { type: 'move', to }))}
                onCheck={(id) => void checkNow([id])}
                onCheckAll={() => void checkNow(null)}
                onRemove={remove}
              />
            )}
          </>
        )}
        {loadingLine && (
          <p className="src-loading" role="status">
            <RefreshIcon />
            {loadingLine}
          </p>
        )}
        {err && (
          <p className="set-err" role="alert">
            {err}
          </p>
        )}
        <div className="src-foot">
          <p>
            Per-tile delay lives in{' '}
            {onOpenDelay ? (
              <button type="button" className="src-link" onClick={onOpenDelay}>
                Settings → Stream delay
              </button>
            ) : (
              'Settings → Stream delay'
            )}
            . To watch a game, go to Live. This section only manages sources.
          </p>
        </div>
      </div>
      {liveUndo.map((p) => (
        <div key={p.entryId} className="src-toast" role="status">
          <span>
            Removed <b>{p.name}</b>
            {p.channels > 0 ? ` and its ${p.channels} ${p.channels === 1 ? 'channel' : 'channels'}` : ''}.
          </span>
          <button
            type="button"
            className="fbtn sm pri"
            onClick={() => void run(() => bridge.undoRemoveSource(p.entryId))}
          >
            Undo
          </button>
          <small aria-hidden="true">{Math.max(0, Math.ceil((p.expiresAt - t) / 1000))} s</small>
        </div>
      ))}
    </>
  );
}

/* ---------------------------------------------------------------- list */

function SourceList({
  entries,
  checking,
  now,
  onFind,
  onManage,
  onEnable,
  onMove,
  onCheck,
  onCheckAll,
  onRemove,
}: {
  entries: SourceEntry[];
  checking: Set<string>;
  now: number;
  onFind: () => void;
  onManage: (id: string) => void;
  onEnable: (id: string, on: boolean) => void;
  onMove: (id: string, to: number) => void;
  onCheck: (id: string) => void;
  onCheckAll: () => void;
  onRemove: (id: string) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const drop = (e: DragEvent, to: number) => {
    e.preventDefault();
    if (drag) onMove(drag, to);
    setDrag(null);
    setOver(null);
  };
  return (
    <section className="src-listwrap" aria-labelledby="src-yours">
      <div className="src-listhead">
        <h4 id="src-yours">
          Your sources <span>{entries.length} · top is tried first · drag or use the arrows to reorder</span>
        </h4>
        <button type="button" className="fbtn sm" onClick={onFind}>
          Find streams
        </button>
        <button type="button" className="fbtn sm" onClick={onCheckAll} disabled={checking.size > 0}>
          <RefreshIcon />
          Check all
        </button>
      </div>
      <ol className="src-list" aria-label="Your sources, in the order EndZone tries them">
        {entries.map((e, i) => (
          <li
            key={e.id}
            className={`src-row${e.enabled ? '' : ' off'}${e.status === 'failing' ? ' bad' : ''}${over === i ? ' over' : ''}`}
            draggable
            onDragStart={(ev) => {
              setDrag(e.id);
              ev.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(ev) => {
              ev.preventDefault();
              setOver(i);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(ev) => drop(ev, i)}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
          >
            <span className="src-grip" aria-hidden="true" title="Drag to reorder" />
            <span className="src-rank" aria-label={e.enabled ? `Priority ${e.rank}` : 'Paused'}>
              {e.enabled ? e.rank : '–'}
            </span>
            <span className={`src-ico k-${e.kind}`}>
              <KindIcon kind={e.kind} />
            </span>
            <div className="src-name">
              <small>{e.kindLabel}</small>
              <b>{e.name}</b>
              <span>
                {e.host || (e.kind === 'playlist' ? 'pasted text' : '—')}
                {e.kind !== 'stream_link' &&
                  ` · ${e.channelCount} ${e.channelCount === 1 ? 'channel' : 'channels'}`}
                {e.hiddenCount > 0 && ` · ${e.hiddenCount} hidden`}
              </span>
            </div>
            <StatusLine
              e={e}
              checking={checking.has(e.id)}
              now={now}
              action={
                (e.status === 'failing' || e.status === 'needs_setup') && (
                  <button type="button" className="src-fix" onClick={() => onManage(e.id)}>
                    {e.status === 'failing' ? 'Fix' : 'Set up'} <span className="sr-only">{e.name}</span>
                  </button>
                )
              }
            />
            <div className="src-acts">
              <button
                type="button"
                className="src-ib"
                aria-label={`Move ${e.name} up`}
                disabled={i === 0}
                onClick={() => onMove(e.id, i - 1)}
              >
                <ChevronIcon up />
              </button>
              <button
                type="button"
                className="src-ib"
                aria-label={`Move ${e.name} down`}
                disabled={i === entries.length - 1}
                onClick={() => onMove(e.id, i + 1)}
              >
                <ChevronIcon />
              </button>
              <button
                type="button"
                className="src-ib"
                aria-label={`Check ${e.name} now`}
                onClick={() => onCheck(e.id)}
                disabled={checking.size > 0}
              >
                <RefreshIcon />
              </button>
              <Switch on={e.enabled} label={`Use ${e.name}`} onChange={(on) => onEnable(e.id, on)} />
              <button type="button" className="fbtn sm" onClick={() => onManage(e.id)}>
                Manage <span className="sr-only">{e.name}</span>
              </button>
              <button
                type="button"
                className="src-ib"
                aria-label={`Remove ${e.name}`}
                onClick={() => onRemove(e.id)}
              >
                <CloseIcon />
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------------------------------------------------------------- add / paste / drop */

const CARDS: [EntryKind, string, string][] = [
  ['playlist', 'Playlist', 'An .m3u link or file. You pick which groups to keep.'],
  ['addon', 'Add-on', 'Its install link, ending in /manifest.json, or a stremio:// link.'],
  ['stream_link', 'Stream link', 'One address for one stream, often ending in .m3u8.'],
  ['tuner', 'Antenna tuner', 'Its address on your network, like 192.168.1.20.'],
];

export function AddBox({
  bridge,
  empty,
  onSaved,
}: {
  bridge: Bridge;
  empty: boolean;
  onSaved: (s: SourcesState) => void;
}) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<SourcePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const detect = async (body: string, fileName: string | null, kind: DetectedKind | null = null) => {
    setErr(null);
    setBusy(true);
    try {
      setPreview(await bridge.detectSource(body, fileName, kind));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const readFile = async (f: File) => {
    const body = await f.text();
    setFile({ name: f.name, text: body });
    setText('');
    await detect(body, f.name);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) void readFile(f);
    else {
      const dropped = e.dataTransfer.getData('text/plain');
      if (dropped) {
        setText(dropped);
        void detect(dropped, null);
      }
    }
  };
  const cancel = () => {
    setPreview(null);
    setFile(null);
    setErr(null);
  };

  return (
    <div
      className={`src-add${dragOver ? ' drag' : ''}${empty && !preview ? ' empty' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      {empty && !preview && (
        <div className="src-empty-head">
          <b>{dragOver ? 'Drop it to see what’s inside' : 'No sources yet'}</b>
          <span>EndZone ships with none. Paste a link or drop a .m3u file to add your first one.</span>
        </div>
      )}
      <form
        className="src-paste"
        onSubmit={(e) => {
          e.preventDefault();
          setFile(null);
          void detect(text, null);
        }}
      >
        <label htmlFor="src-paste" className="sr-only">
          Paste a link, a playlist or an add-on address
        </label>
        <textarea
          id="src-paste"
          className={`inp${!file && text.includes('\n') ? ' multi' : ''}`}
          rows={!file && text.includes('\n') ? 4 : 1}
          value={file ? `${file.name} (dropped file)` : text}
          readOnly={file != null}
          placeholder="Paste a link, a playlist or an add-on address"
          aria-describedby="src-paste-hint"
          onChange={(e) => {
            setText(e.target.value);
            setPreview(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !text.includes('\n')) {
              e.preventDefault();
              setFile(null);
              void detect(text, null);
            }
          }}
        />
        {/* Drop only: the phone build has no file inputs (android_config_tests). */}
        <span className="src-file" aria-hidden="true">
          or drop an .m3u file
        </span>
        <button type="submit" className="fbtn pri" disabled={busy || (!text.trim() && !file)}>
          {busy ? 'Looking…' : preview ? 'Re-check' : 'Add'}
        </button>
      </form>
      <p className="hint" id="src-paste-hint">
        We work out what it is: playlist, add-on, stream link or antenna tuner. You see what’s inside before
        anything is saved. {ADD_ONLY_SAVES}
      </p>
      {err && (
        <p className="set-err" role="alert">
          {err}
        </p>
      )}
      {preview && (
        <Preview
          preview={preview}
          text={file ? file.text : text}
          onPick={(k) => void detect(file ? file.text : text, null, k)}
          onCancel={cancel}
          onSave={async (req) => {
            setErr(null);
            try {
              onSaved(await bridge.saveSource(req));
              setPreview(null);
              setText('');
              setFile(null);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        />
      )}
      {empty && !preview && (
        <ul className="src-cards" aria-label="What you can add">
          {CARDS.map(([k, title, body]) => (
            <li key={k}>
              <span className={`src-ico k-${k}`}>
                <KindIcon kind={k} />
              </span>
              <b>{title}</b>
              <span>{body}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Preview({
  preview: p,
  text,
  onPick,
  onCancel,
  onSave,
}: {
  preview: SourcePreview;
  text: string;
  onPick: (k: DetectedKind) => void;
  onCancel: () => void;
  onSave: (req: Parameters<Bridge['saveSource']>[0]) => Promise<void>;
}) {
  const [name, setName] = useState(p.name);
  const [carries, setCarries] = useState('');
  const [referer, setReferer] = useState('');
  const [agent, setAgent] = useState('');
  const [off, setOff] = useState<Set<string>>(new Set());
  useEffect(() => setName(p.name), [p.name]);
  const unknown = p.kind === 'unknown';
  const kept = p.playlist
    ? p.playlist.groups.filter((g) => !off.has(g.name)).reduce((n, g) => n + g.count, 0)
    : 0;
  const headers: [string, string][] = [];
  if (referer.trim()) headers.push(['Referer', referer.trim()]);
  if (agent.trim()) headers.push(['User-Agent', agent.trim()]);
  const save = (force: boolean) =>
    onSave({
      kind: p.kind,
      address: p.address,
      text: p.kind === 'm3u_text' ? text : '',
      name,
      carries,
      headers,
      force,
      failedReason: force && p.problem ? `${p.problem.reason} ${p.problem.nextStep}` : '',
      groupsOff: [...off],
    });

  return (
    <div className="src-preview" aria-label="Preview" role="region">
      {p.problem && (
        <div className={`src-problem${unknown ? ' hard' : ''}`} role="alert">
          <b>{p.problem.reason}</b>
          <span>{p.problem.nextStep}</span>
          <div className="src-pick">
            {!unknown && (
              <button type="button" className="fbtn sm" onClick={() => void save(true)}>
                Save anyway
              </button>
            )}
            <span>{unknown ? 'Or pick the type:' : 'Not right? Pick the type:'}</span>
            {PICK.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className="fbtn sm"
                aria-pressed={p.kind === k}
                onClick={() => onPick(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {!unknown && (
        <div className="grid2">
          <Box title={KIND_TITLE[p.kind]} aside={p.host || undefined}>
            <ul className="src-checks">
              {p.checks.map((c) => (
                <li key={c.text} className={c.ok ? 'ok' : 'warn'}>
                  <i aria-hidden="true">{c.ok ? '✓' : '!'}</i>
                  <span className={c.ok ? undefined : 'sr-only'}>{c.ok ? '' : 'Warning: '}</span>
                  {c.text}
                </li>
              ))}
            </ul>
            <label className="lbl" htmlFor="src-name">
              Name <span className="hint">just for you</span>
            </label>
            <input
              id="src-name"
              className="inp"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
            {p.kind === 'stream_link' && (
              <>
                <label className="lbl" htmlFor="src-carries">
                  It carries <span className="hint">a channel or game; used to match it to a game</span>
                </label>
                <input
                  id="src-carries"
                  className="inp"
                  value={carries}
                  maxLength={160}
                  placeholder="Example Sports 1"
                  onChange={(e) => setCarries(e.target.value)}
                />
                <details className="src-adv">
                  <summary>Advanced: Referer and User-Agent</summary>
                  <HeaderFields referer={referer} agent={agent} onReferer={setReferer} onAgent={setAgent} />
                </details>
              </>
            )}
          </Box>
          {p.playlist ? (
            <Box title="Keep these groups" aside="you can change this later">
              {p.playlist.groups.length > 0 ? (
                <ul className="src-groups">
                  {p.playlist.groups.map((g) => (
                    <li key={g.name}>
                      <Switch
                        on={!off.has(g.name)}
                        label={`Keep ${g.name}`}
                        onChange={(on) =>
                          setOff((s) => {
                            const n = new Set(s);
                            if (on) n.delete(g.name);
                            else n.add(g.name);
                            return n;
                          })
                        }
                      />
                      <span>{g.name}</span>
                      <b>{g.count}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">No groups in this playlist.</p>
              )}
              {p.playlist.first.length > 0 && (
                <>
                  <p className="lbl src-first">First channels</p>
                  <ul className="src-firstlist">
                    {p.playlist.first.map((c, i) => (
                      <li key={`${c}-${i}`}>{c}</li>
                    ))}
                  </ul>
                </>
              )}
            </Box>
          ) : p.addon ? (
            <AddonProvides info={p.addon} />
          ) : null}
        </div>
      )}
      <div className="src-previewfoot">
        {!unknown && (
          <button
            type="button"
            className="fbtn pri"
            disabled={p.problem != null}
            onClick={() => void save(false)}
          >
            {p.playlist ? `Save ${kept} ${kept === 1 ? 'channel' : 'channels'}` : 'Save source'}
          </button>
        )}
        <button type="button" className="fbtn" onClick={onCancel}>
          Cancel
        </button>
        <span className="hint">{ADD_ONLY_SAVES}</span>
      </div>
    </div>
  );
}

function HeaderFields({
  referer,
  agent,
  onReferer,
  onAgent,
}: {
  referer: string;
  agent: string;
  onReferer: (v: string) => void;
  onAgent: (v: string) => void;
}) {
  return (
    <div className="src-hdrs">
      <label className="lbl" htmlFor="src-referer">
        Referer
      </label>
      <input
        id="src-referer"
        className="inp"
        value={referer}
        maxLength={512}
        onChange={(e) => onReferer(e.target.value)}
      />
      <label className="lbl" htmlFor="src-agent">
        User-Agent
      </label>
      <input
        id="src-agent"
        className="inp"
        value={agent}
        maxLength={512}
        onChange={(e) => onAgent(e.target.value)}
      />
      <p className="hint">Only if the source asks for them. Other headers are never sent.</p>
    </div>
  );
}

function AddonProvides({ info, children }: { info: AddonInfo; children?: ReactNode }) {
  return (
    <Box title="What it provides" aside={info.version ? `v${info.version}` : undefined}>
      <ul className="src-checks">
        <li className={info.supportsLive ? 'ok' : 'warn'}>
          <i aria-hidden="true">{info.supportsLive ? '✓' : '!'}</i>
          {info.supportsLive ? 'Live catalogs' : 'No live catalogs listed'}
        </li>
        <li className={info.hasStreams ? 'ok' : 'warn'}>
          <i aria-hidden="true">{info.hasStreams ? '✓' : '!'}</i>
          {info.hasStreams ? 'Streams' : 'It doesn’t say it provides streams'}
        </li>
      </ul>
      {children ??
        (info.catalogs.length > 0 && (
          <ul className="src-firstlist">
            {info.catalogs.map((c) => (
              <li key={c.key}>{c.name}</li>
            ))}
          </ul>
        ))}
    </Box>
  );
}

/* ---------------------------------------------------------------- manage views */

function Manage({
  bridge,
  entry: e,
  count,
  checking,
  now,
  onBack,
  onState,
  onError,
  onRemove,
  onCheck,
  onRefresh,
}: {
  bridge: Bridge;
  entry: SourceEntry;
  count: number;
  checking: boolean;
  now: number;
  onBack: () => void;
  onState: (s: SourcesState) => void;
  onError: (e: string | null) => void;
  onRemove: () => void;
  onCheck: () => void;
  onRefresh: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(e.name);
  useEffect(() => setName(e.name), [e.name]);
  const edit = async (change: Parameters<Bridge['editSource']>[1]) => {
    onError(null);
    try {
      onState(await bridge.editSource(e.id, change));
    } catch (x) {
      onError(errText(x));
    }
  };
  const shown = e.channelCount - e.hiddenCount;
  return (
    <div className="src-manage">
      <nav className="src-crumbs" aria-label="Breadcrumb">
        <button type="button" className="fbtn sm" onClick={onBack}>
          ← All sources
        </button>
        <span aria-hidden="true">/</span>
        <b aria-current="page">{e.name}</b>
      </nav>
      <div className="src-mhead">
        <span className={`src-ico k-${e.kind}`}>
          <KindIcon kind={e.kind} />
        </span>
        <div>
          <small>
            {e.kindLabel}
            {e.kind !== 'stream_link' && ` · ${e.channelCount} channels · ${shown} used`}
          </small>
          {renaming ? (
            <form
              className="inrow"
              onSubmit={(x) => {
                x.preventDefault();
                void edit({ type: 'rename', name });
                setRenaming(false);
              }}
            >
              <label htmlFor="src-rename" className="sr-only">
                Name
              </label>
              <input
                id="src-rename"
                className="inp"
                value={name}
                maxLength={80}
                autoFocus
                onChange={(x) => setName(x.target.value)}
              />
              <button type="submit" className="fbtn sm pri">
                Save
              </button>
              <button type="button" className="fbtn sm" onClick={() => setRenaming(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <h4>{e.name}</h4>
          )}
        </div>
        <StatusLine e={e} checking={checking} now={now} />
      </div>
      <div className="src-bar">
        <Switch on={e.enabled} label={`Use ${e.name}`} onChange={(on) => void edit({ type: 'enable', on })} />
        <span>{e.enabled ? 'Enabled' : 'Paused'}</span>
        <span className="src-sep" aria-hidden="true" />
        <span>
          Priority <b className="src-rank">{e.rank}</b> of {count}
        </span>
        <button
          type="button"
          className="src-ib"
          aria-label="Move up"
          disabled={e.rank <= 1}
          onClick={() => void edit({ type: 'move', to: e.rank - 2 })}
        >
          <ChevronIcon up />
        </button>
        <button
          type="button"
          className="src-ib"
          aria-label="Move down"
          disabled={e.rank >= count}
          onClick={() => void edit({ type: 'move', to: e.rank })}
        >
          <ChevronIcon />
        </button>
        <span className="hint">
          {e.kind === 'playlist' || e.kind === 'tuner'
            ? 'Hidden channels are never used.'
            : 'Priority 1 is tried first.'}
        </span>
        <span className="src-grow" />
        <button type="button" className="fbtn sm" onClick={onCheck} disabled={checking}>
          <RefreshIcon />
          Check now
        </button>
        <button type="button" className="fbtn sm" onClick={() => setRenaming(true)}>
          Rename
        </button>
        <button type="button" className="fbtn sm src-danger" onClick={onRemove}>
          Remove
        </button>
      </div>
      {e.status === 'failing' && e.reason && (
        <p className="src-problem" role="status">
          <b>Last check failed.</b> <span>{e.reason}</span>
        </p>
      )}
      {(e.kind === 'playlist' || e.kind === 'tuner') && (
        <ChannelsView
          bridge={bridge}
          entry={e}
          onState={onState}
          onError={onError}
          onRefresh={onRefresh}
          busy={checking}
        />
      )}
      {e.kind === 'addon' && <AddonView bridge={bridge} entry={e} edit={edit} onError={onError} />}
      {e.kind === 'addon' && e.channelCount > 0 && (
        <ChannelsView
          bridge={bridge}
          entry={e}
          onState={onState}
          onError={onError}
          onRefresh={onRefresh}
          busy={checking}
        />
      )}
      {e.kind === 'stream_link' && <StreamView bridge={bridge} entry={e} edit={edit} />}
    </div>
  );
}

function ChannelsView({
  bridge,
  entry: e,
  onState,
  onError,
  onRefresh,
  busy,
}: {
  bridge: Bridge;
  entry: SourceEntry;
  onState: (s: SourcesState) => void;
  onError: (e: string | null) => void;
  onRefresh: () => void;
  busy: boolean;
}) {
  const [rows, setRows] = useState<ChannelView[]>([]);
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<{ id: string; name: string; was: string } | null>(null);
  const [tests, setTests] = useState<Record<string, TestVerdict | 'testing'>>({});
  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: 'testing' }));
    try {
      const v = await bridge.testStream({ sourceId: id });
      setTests((t) => ({ ...t, [id]: v }));
    } catch (x) {
      setTests((t) => ({ ...t, [id]: { ok: false, reason: errText(x), nextStep: '' } }));
    }
  };
  const load = useCallback(() => {
    void bridge
      .listChannels(e.id)
      .then((rows) => {
        bindSourceEntries(
          e.id,
          rows.map((c) => c.id),
        );
        setRows(rows);
      })
      .catch((x: unknown) => onError(errText(x)));
  }, [bridge, e.id, onError]);
  useEffect(load, [load, e.channelCount, e.hiddenCount, e.lastChecked]);
  const edit = async (change: Parameters<Bridge['editSource']>[1]) => {
    onError(null);
    try {
      onState(await bridge.editSource(e.id, change));
      load();
    } catch (x) {
      onError(errText(x));
    }
  };
  const ql = q
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const shown = rows.filter((r) => {
    if (group != null && r.group !== group) return false;
    if (!ql) return true;
    const name = r.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    return ql.split(/\s+/).every((w) => name.includes(w));
  });
  const allSel = shown.length > 0 && shown.every((r) => sel.has(r.id));
  return (
    <>
      {e.address && e.kind !== 'addon' && (
        <div className="src-bar">
          <code className="src-addr">{e.address}</code>
          <button type="button" className="fbtn sm" onClick={onRefresh} disabled={busy}>
            <RefreshIcon />
            Refresh now
          </button>
          <span className="hint">
            Reads the {e.kind === 'tuner' ? 'tuner’s lineup' : 'playlist'} again. Only when you ask; nothing
            refreshes on its own.
            {e.skipped > 0 && ` Last read skipped ${e.skipped} ${e.skipped === 1 ? 'line' : 'lines'}.`}
          </span>
        </div>
      )}
      <div className={e.groups.length ? 'src-chgrid' : undefined}>
        {e.groups.length > 0 && (
          <div className="src-groupcol">
            <h4 className="src-h">Groups</h4>
            <ul className="src-groups">
              {e.groups.map((g) => (
                <li key={g.name} className={group === g.name ? 'cur' : undefined}>
                  <Switch
                    on={g.on}
                    label={`Use ${g.name}`}
                    onChange={(on) => void edit({ type: 'group', group: g.name, on })}
                  />
                  <button
                    type="button"
                    className="src-glink"
                    aria-pressed={group === g.name}
                    onClick={() => setGroup(group === g.name ? null : g.name)}
                  >
                    {g.name}
                  </button>
                  <b>{g.count}</b>
                </li>
              ))}
            </ul>
            <p className="hint">
              Turn a group off to stop using all its channels at once. Click a name to list only it.
            </p>
          </div>
        )}
        <div className="src-chcol">
          <div className="src-chtools">
            <label htmlFor="src-chq" className="sr-only">
              Search channels
            </label>
            <input
              id="src-chq"
              className="inp"
              type="search"
              value={q}
              placeholder={`Search ${shown.length} channels${group ? ` in ${group}` : ''}`}
              onChange={(x) => setQ(x.target.value)}
            />
            {sel.size > 0 && <span className="src-count">{sel.size} selected</span>}
            <button
              type="button"
              className="fbtn sm"
              disabled={sel.size === 0}
              onClick={() => {
                void edit({ type: 'hide_channels', ids: [...sel], hidden: true });
                setSel(new Set());
              }}
            >
              Hide
            </button>
            <button
              type="button"
              className="fbtn sm"
              disabled={sel.size === 0}
              onClick={() => {
                void edit({ type: 'hide_channels', ids: [...sel], hidden: false });
                setSel(new Set());
              }}
            >
              Unhide
            </button>
            {group && (
              <button
                type="button"
                className="fbtn sm"
                onClick={() => void edit({ type: 'hide_group', group, hidden: true })}
              >
                Hide all in {group}
              </button>
            )}
          </div>
          <table className="src-table">
            <thead>
              <tr>
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label="Select all shown channels"
                    checked={allSel}
                    onChange={() => setSel(allSel ? new Set() : new Set(shown.map((r) => r.id)))}
                  />
                </th>
                <th scope="col">Channel</th>
                <th scope="col">Group</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, 300).map((r) => (
                <tr key={r.id} className={r.hidden || r.groupOff ? 'off' : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.name}`}
                      checked={sel.has(r.id)}
                      onChange={() =>
                        setSel((s) => {
                          const n = new Set(s);
                          if (n.has(r.id)) n.delete(r.id);
                          else n.add(r.id);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td>
                    {renaming?.id === r.id ? (
                      <form
                        className="inrow"
                        onSubmit={(x) => {
                          x.preventDefault();
                          void edit({ type: 'rename_channel', channel: r.id, name: renaming.name });
                          setRenaming(null);
                        }}
                      >
                        <label htmlFor={`src-ch-${r.id}`} className="sr-only">
                          New name for {r.name}
                        </label>
                        <input
                          id={`src-ch-${r.id}`}
                          className="inp"
                          value={renaming.name}
                          autoFocus
                          maxLength={80}
                          onChange={(x) => setRenaming({ ...renaming, name: x.target.value })}
                          onKeyDown={(x) => {
                            if (x.key !== 'Escape') return;
                            // Handled here: back must not also close the view.
                            x.preventDefault();
                            x.stopPropagation();
                            setRenaming(null);
                          }}
                        />
                        <small className="hint">was “{renaming.was}”</small>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="src-chname"
                        title="Rename"
                        onClick={() => setRenaming({ id: r.id, name: r.name, was: r.name })}
                      >
                        {r.name}
                      </button>
                    )}
                  </td>
                  <td>{r.group || '—'}</td>
                  <td className="src-chacts">
                    <ChannelTest v={tests[r.id]} />
                    <button
                      type="button"
                      className="fbtn sm"
                      disabled={tests[r.id] === 'testing'}
                      aria-label={`Test ${r.name}`}
                      onClick={() => void test(r.id)}
                    >
                      Test
                    </button>
                    <button
                      type="button"
                      className="src-ib"
                      aria-pressed={!r.hidden}
                      aria-label={r.hidden ? `Unhide ${r.name}` : `Hide ${r.name}`}
                      onClick={() => void edit({ type: 'hide_channels', ids: [r.id], hidden: !r.hidden })}
                    >
                      <EyeIcon />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length > 300 && <p className="hint">Showing the first 300. Search to find the rest.</p>}
          {rows.length === 0 && (
            <p className="hint">No channels yet.{e.address ? ' Use Refresh now to read them.' : ''}</p>
          )}
        </div>
      </div>
    </>
  );
}

/** A channel's Test result: short in the row, the reason and next step on hover and for screen readers. */
function ChannelTest({ v }: { v: TestVerdict | 'testing' | undefined }) {
  if (!v) return null;
  if (v === 'testing')
    return (
      <span className="hint" role="status">
        Testing…
      </span>
    );
  const full = [v.reason, v.nextStep && `Next: ${v.nextStep}`].filter(Boolean).join(' ');
  return (
    <span className={v.ok ? 'ok' : 'bad'} role="status" title={full}>
      {v.ok ? 'Answers' : 'Fails'}
      <span className="sr-only">: {full}</span>
    </span>
  );
}

function AddonView({
  bridge,
  entry: e,
  edit,
  onError,
}: {
  bridge: Bridge;
  entry: SourceEntry;
  edit: (c: Parameters<Bridge['editSource']>[1]) => Promise<void>;
  onError: (e: string | null) => void;
}) {
  const [info, setInfo] = useState<AddonInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [addr, setAddr] = useState('');
  const load = useCallback(() => {
    if (!e.address) return;
    setLoading(true);
    setWhy(null);
    bridge
      .addonDetails(e.id)
      .then((i) => setInfo(i))
      .catch((x: unknown) => setWhy(errText(x)))
      .finally(() => setLoading(false));
  }, [bridge, e.id, e.address]);
  useEffect(load, [load]);
  const off = new Set(e.catalogsOff);
  return (
    <div className="grid2">
      <Box title="Address">
        {e.address ? (
          <code className="src-addr">{e.address}</code>
        ) : (
          <p className="hint">No address yet: paste it below.</p>
        )}
        {info && (
          <div className="inrow src-gap">
            <button
              type="button"
              className="fbtn sm"
              onClick={() =>
                void bridge.openExternal(info.configureUrl).catch((x: unknown) => onError(errText(x)))
              }
            >
              Configure ↗
            </button>
            <span className="hint">
              Opens the add-on’s own page. Paste the new address it gives you here.
            </span>
          </div>
        )}
        <form
          className="inrow src-gap"
          onSubmit={(x) => {
            x.preventDefault();
            void edit({ type: 'addon_address', address: addr.trim() }).then(() => setAddr(''));
          }}
        >
          <label htmlFor="src-addon-addr" className="sr-only">
            New add-on address
          </label>
          <input
            id="src-addon-addr"
            className="inp"
            value={addr}
            placeholder="https://…/manifest.json"
            onChange={(x) => setAddr(x.target.value)}
          />
          <button type="submit" className="fbtn sm" disabled={!addr.trim()}>
            Use this address
          </button>
        </form>
        {info?.update && <p className="hint">{info.update}</p>}
        <p className="hint">
          Its {e.channelCount} saved {e.channelCount === 1 ? 'channel goes' : 'channels go'} with it if you
          remove it.
        </p>
      </Box>
      {info ? (
        <AddonProvides info={info}>
          <ul className="src-groups">
            {info.catalogs.map((c) => (
              <li key={c.key}>
                <Switch
                  on={!off.has(c.key)}
                  label={`Search ${c.name}`}
                  onChange={(on) => void edit({ type: 'catalog', key: c.key, on })}
                />
                <span>{c.name}</span>
                <small>{c.type}</small>
              </li>
            ))}
          </ul>
          <p className="hint">Catalogs switched off are not searched when you watch a game.</p>
        </AddonProvides>
      ) : (
        <Box title="What it provides">
          <p className="hint" role="status">
            {loading ? 'Reading the add-on…' : (why ?? 'Paste the add-on’s address to see what it provides.')}
          </p>
          {why && (
            <button type="button" className="fbtn sm" onClick={load}>
              Try again
            </button>
          )}
        </Box>
      )}
    </div>
  );
}

function VerdictPanel({ v }: { v: TestVerdict }) {
  return (
    <div className={`src-verdict ${v.ok ? 'ok' : 'bad'}`} role="status">
      <b>{v.ok ? 'It answers' : 'It didn’t work'}</b>
      <span>{v.reason}</span>
      {v.nextStep && <span className="next">Next: {v.nextStep}</span>}
    </div>
  );
}

function StreamView({
  bridge,
  entry: e,
  edit,
}: {
  bridge: Bridge;
  entry: SourceEntry;
  edit: (c: Parameters<Bridge['editSource']>[1]) => Promise<void>;
}) {
  const header = (k: string) => e.headers.find(([n]) => n.toLowerCase() === k.toLowerCase())?.[1] ?? '';
  const [name, setName] = useState(e.name);
  const [address, setAddress] = useState(e.address);
  const [carries, setCarries] = useState(e.carries);
  const [referer, setReferer] = useState(header('Referer'));
  const [agent, setAgent] = useState(header('User-Agent'));
  const [verdict, setVerdict] = useState<TestVerdict | null>(null);
  const [testing, setTesting] = useState(false);
  const headers: [string, string][] = [];
  if (referer.trim()) headers.push(['Referer', referer.trim()]);
  if (agent.trim()) headers.push(['User-Agent', agent.trim()]);
  const test = async () => {
    setTesting(true);
    try {
      setVerdict(await bridge.testStream({ url: address.trim(), headers }));
    } catch (x) {
      setVerdict({ ok: false, reason: errText(x), nextStep: '' });
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="grid2">
      <Box title="Stream link">
        <form
          className="src-form"
          onSubmit={(x) => {
            x.preventDefault();
            void edit({ type: 'stream_link', name, address, carries, headers });
          }}
        >
          <label className="lbl" htmlFor="src-sl-name">
            Name
          </label>
          <input
            id="src-sl-name"
            className="inp"
            value={name}
            maxLength={80}
            onChange={(x) => setName(x.target.value)}
          />
          <label className="lbl" htmlFor="src-sl-addr">
            Address
          </label>
          <input
            id="src-sl-addr"
            className="inp"
            value={address}
            onChange={(x) => setAddress(x.target.value)}
          />
          <label className="lbl" htmlFor="src-sl-carries">
            It carries <span className="hint">used to match it to a game</span>
          </label>
          <input
            id="src-sl-carries"
            className="inp"
            value={carries}
            maxLength={160}
            placeholder="Example Sports 1"
            onChange={(x) => setCarries(x.target.value)}
          />
          <details className="src-adv" open={e.headers.length > 0}>
            <summary>Advanced: Referer and User-Agent</summary>
            <HeaderFields referer={referer} agent={agent} onReferer={setReferer} onAgent={setAgent} />
          </details>
          <div className="inrow src-gap">
            <button type="submit" className="fbtn sm pri">
              Save changes
            </button>
          </div>
        </form>
      </Box>
      <Box title="Test" aside="checks the address answers · nothing plays">
        <button
          type="button"
          className="fbtn sm"
          onClick={() => void test()}
          disabled={testing || !address.trim()}
        >
          {testing ? 'Testing…' : verdict ? 'Test again' : 'Test'}
        </button>
        {verdict && <VerdictPanel v={verdict} />}
        <p className="hint">
          One short request with your headers, the app’s normal timeouts and redirect rules. It can’t prove
          the stream plays; Live does that.
        </p>
      </Box>
    </div>
  );
}

/* ---------------------------------------------------------------- find streams */

function FindStreams({
  bridge,
  games,
  state,
  onBack,
  onState,
  onError,
}: {
  bridge: Bridge;
  games: GameView[];
  state: SourcesState;
  onBack: () => void;
  onState: (s: SourcesState) => void;
  onError: (e: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<FoundStream[] | null>(null);
  const [tests, setTests] = useState<Record<string, TestVerdict | 'testing'>>({});
  const nameOf = (id: string) => {
    const g = games.find((x) => x.id === id);
    return g ? gameName(g) : id;
  };
  const search = async (query: string) => {
    onError(null);
    try {
      setFound(await bridge.findStreams(query));
    } catch (x) {
      onError(errText(x));
    }
  };
  const act = async (f: () => Promise<SourcesState>) => {
    onError(null);
    try {
      onState(await f());
      if (q.trim()) setFound(await bridge.findStreams(q));
    } catch (x) {
      onError(errText(x));
    }
  };
  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: 'testing' }));
    try {
      const v = await bridge.testStream({ sourceId: id });
      setTests((t) => ({ ...t, [id]: v }));
    } catch (x) {
      setTests((t) => ({ ...t, [id]: { ok: false, reason: errText(x), nextStep: '' } }));
    }
  };
  const pins = state.pins ?? [];
  return (
    <div className="src-find">
      <nav className="src-crumbs" aria-label="Breadcrumb">
        <button type="button" className="fbtn sm" onClick={onBack}>
          ← All sources
        </button>
        <span aria-hidden="true">/</span>
        <b aria-current="page">Find streams</b>
        <span className="hint src-grow-r">This only checks streams. To watch a game, go to Live.</span>
      </nav>
      <form
        className="src-paste"
        role="search"
        onSubmit={(x) => {
          x.preventDefault();
          void search(q);
        }}
      >
        <label htmlFor="src-find" className="sr-only">
          Find streams for a game or team
        </label>
        <input
          id="src-find"
          className="inp"
          type="search"
          value={q}
          placeholder="Find streams for a game or team"
          onChange={(x) => setQ(x.target.value)}
        />
        <span className="hint">searches every enabled source</span>
        <button type="submit" className="fbtn pri" disabled={!q.trim()}>
          Search
        </button>
      </form>
      {found && (
        <section aria-labelledby="src-found">
          <h4 className="src-h" id="src-found">
            {found.length} {found.length === 1 ? 'stream matches' : 'streams match'}
            {found[0]?.game && <span> · {found[0].game}</span>}
          </h4>
          {found.length === 0 ? (
            <p className="hint">Nothing in your sources names that team or game. Try one team name.</p>
          ) : (
            <ul className="src-results">
              {found.map((f) => {
                const tv = tests[f.sourceId];
                return (
                  <li
                    key={`${f.sourceId}-${f.gameId ?? ''}`}
                    className={`${f.pinned ? 'pinned' : ''}${f.entryEnabled ? '' : ' off'}`}
                  >
                    <span className={`src-ico k-${f.entryKind}`}>
                      <KindIcon kind={f.entryKind} />
                    </span>
                    <div className="src-name">
                      <b>{f.label}</b>
                      <span>
                        from <b>{f.entryName}</b> · {f.reason}
                      </span>
                    </div>
                    <div className="src-tv">
                      {!f.entryEnabled ? (
                        <span className="hint">Source is paused</span>
                      ) : tv === 'testing' ? (
                        <span className="hint" role="status">
                          Testing…
                        </span>
                      ) : tv ? (
                        <span className={tv.ok ? 'ok' : 'bad'} role="status" title={tv.nextStep || undefined}>
                          {tv.ok ? tv.reason : `Fails · ${tv.reason}`}
                        </span>
                      ) : (
                        <span className="hint">not tested yet</span>
                      )}
                    </div>
                    <div className="src-acts">
                      {f.entryEnabled ? (
                        <>
                          <button
                            type="button"
                            className="fbtn sm"
                            disabled={tv === 'testing'}
                            onClick={() => void test(f.sourceId)}
                          >
                            {tv && tv !== 'testing' ? 'Test again' : 'Test'}{' '}
                            <span className="sr-only">{f.label}</span>
                          </button>
                          {f.gameId &&
                            (f.pinned ? (
                              <button
                                type="button"
                                className="fbtn sm pri"
                                aria-pressed="true"
                                onClick={() => void act(() => bridge.pinStream(f.gameId!, null))}
                              >
                                ★ Preferred<span className="sr-only">, unpin {f.label}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="fbtn sm"
                                aria-pressed="false"
                                onClick={() => void act(() => bridge.pinStream(f.gameId!, f.sourceId))}
                              >
                                ★ Pin <span className="sr-only">{f.label}</span>
                              </button>
                            ))}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="fbtn sm"
                          onClick={() =>
                            void act(() => bridge.editSource(f.entryId, { type: 'enable', on: true }))
                          }
                        >
                          Turn on <span className="sr-only">{f.entryName}</span>
                        </button>
                      )}
                    </div>
                    {tv && tv !== 'testing' && !tv.ok && tv.nextStep && (
                      <p className="src-next">Next: {tv.nextStep}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      <Box title="Your pins" aside={`${pins.length} · used first for that game`}>
        {pins.length === 0 ? (
          <p className="hint">No pins yet. Pin a stream above and it is tried first for that game.</p>
        ) : (
          <ul className="list">
            {pins.map((p) => (
              <li key={p.gameId}>
                <span>{nameOf(p.gameId)}</span>
                <span aria-hidden="true">→</span>
                <b>{p.label}</b>
                <button
                  type="button"
                  className="rm-btn"
                  onClick={() => void act(() => bridge.pinStream(p.gameId, null))}
                >
                  Unpin <span className="sr-only">{p.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Box>
    </div>
  );
}
