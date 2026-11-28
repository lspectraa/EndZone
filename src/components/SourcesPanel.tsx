import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import { validateHttpUrl, validateManifestUrl } from '../bridge';
import type {
  EngineMode,
  GameView,
  ListedChannel,
  PictureStatus,
  ManifestRead,
  Settings,
  SourcesState,
  StreamTriage,
  TileView,
  TunerChannel,
} from '../types';
import { sportLabel } from '../lib/format';
import { matchGame } from '../lib/matchGame';
import { Dialog } from './Dialog';

type Tab = 'url' | 'addon' | 'tuner';

interface Props {
  bridge: Bridge;
  mode: EngineMode;
  tiles: TileView[];
  games: GameView[];
  onClose: () => void;
  onNudgeDelay: (tile: number, deltaMs: number) => void;
  /** `follow` is true to line the delay up from the picture again. */
  onFollowPicture: (tile: number, follow: boolean) => void;
  onSourcesChanged: (s: SourcesState) => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function pictureNote(detection: TileView['detection'], locked: boolean, picture: PictureStatus): string {
  if (detection === 'data_only') return 'no frame access';
  if (locked) return 'delay held · the picture still checks for breaks';
  switch (picture) {
    case 'reading':
      return 'lined up from the game clock';
    case 'learning':
      return 'learning the on-screen clock';
    case 'held':
      return 'delay held · the picture still checks for breaks';
    case 'off':
      return 'waiting for a decoded picture';
    default: {
      const _never: never = picture;
      return _never;
    }
  }
}

function formatDelay(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function catalogLabel(c: { name: string | null; id: string }): string {
  const name = c.name?.trim();
  return name ? name : c.id;
}

function TileTable({
  tiles,
  games,
  onNudge,
  onFollow,
}: {
  tiles: TileView[];
  games: GameView[];
  onNudge: Props['onNudgeDelay'];
  onFollow: Props['onFollowPicture'];
}) {
  return (
    <table className="src-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Game</th>
          <th>Source</th>
          <th>Break detection</th>
          <th>Delay</th>
        </tr>
      </thead>
      <tbody>
        {tiles.map((t) => {
          const g = games.find((x) => x.id === t.gameId);
          const dataOnly = t.detection === 'data_only';
          const locked = t.delayLocked === true;
          return (
            <tr key={t.index}>
              <td className="n">{t.index + 1}</td>
              <td>
                {g ? `${g.away.abbr} @ ${g.home.abbr}` : 'Unmatched'}
                <small>
                  {t.matchedBy === 'manual' ? 'mapped by you' : t.matchedBy ? 'matched by schedule' : '—'}
                </small>
              </td>
              <td>
                <b>{t.source?.typeLabel ?? 'None'}</b>
                <small>{t.source?.detail ?? ''}</small>
              </td>
              <td>
                {dataOnly ? 'Data only (DRM)' : 'Data + scorebug'}
                <small>{pictureNote(t.detection, locked, t.picture ?? 'off')}</small>
              </td>
              <td className="dly">
                <span className="delay-ctl">
                  <button
                    aria-label={`Less delay by 30 seconds for tile ${t.index + 1}`}
                    onClick={() => onNudge(t.index, -30_000)}
                  >
                    −30s
                  </button>
                  <button
                    aria-label={`Less delay for tile ${t.index + 1}`}
                    onClick={() => onNudge(t.index, -500)}
                  >
                    −
                  </button>
                  <span>{formatDelay(t.delayMs)}</span>
                  <button
                    aria-label={`More delay for tile ${t.index + 1}`}
                    onClick={() => onNudge(t.index, 500)}
                  >
                    +
                  </button>
                  <button
                    aria-label={`More delay by 30 seconds for tile ${t.index + 1}`}
                    onClick={() => onNudge(t.index, 30_000)}
                  >
                    +30s
                  </button>
                  <label className="delay-min">
                    <input
                      aria-label={`Stream delay minutes for tile ${t.index + 1}`}
                      type="number"
                      min={0}
                      max={10}
                      step={1}
                      value={Math.floor(t.delayMs / 60_000)}
                      onChange={(e) => {
                        const mins = Number(e.target.value);
                        if (!Number.isFinite(mins)) return;
                        const secs = Math.round((t.delayMs % 60_000) / 1000);
                        const next = Math.min(
                          10 * 60_000,
                          Math.max(0, Math.trunc(mins) * 60_000 + secs * 1000),
                        );
                        onNudge(t.index, next - t.delayMs);
                      }}
                    />
                    min
                  </label>
                  {!dataOnly && (
                    <button
                      className="delay-follow"
                      aria-label={
                        locked
                          ? `Follow the picture for tile ${t.index + 1}`
                          : `Hold delay for tile ${t.index + 1}`
                      }
                      onClick={() => onFollow(t.index, locked)}
                    >
                      {locked ? 'Follow picture' : 'Hold'}
                    </button>
                  )}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function SourcesPanel(p: Props) {
  const [tab, setTab] = useState<Tab>('url');
  const [state, setState] = useState<SourcesState>({ sources: [], tiles: [] });
  const [url, setUrl] = useState('');
  const [hint, setHint] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manUrl, setManUrl] = useState('');
  const [readUrl, setReadUrl] = useState('');
  const [manifest, setManifest] = useState<ManifestRead | null>(null);
  const [catalog, setCatalog] = useState('all');
  const [query, setQuery] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(() => new Set());
  const [triage, setTriage] = useState<{ channel: ListedChannel; t: StreamTriage } | null>(null);
  const [host, setHost] = useState('');
  const [m3u, setM3u] = useState('');
  const [channels, setChannels] = useState<TunerChannel[]>([]);
  const [saved, setSaved] = useState<Settings['savedAddons']>([]);

  useEffect(() => {
    void p.bridge.listSources().then(setState);
    void p.bridge.getSettings().then((s) => setSaved(s.savedAddons));
  }, [p.bridge]);

  const update = (s: SourcesState) => {
    setState(s);
    p.onSourcesChanged(s);
  };
  const run = async (f: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const nextTile = Math.min(8, state.sources.length + 1);
  const catalogLabels = manifest?.catalogs.map(catalogLabel) ?? [];
  const activeCatalog =
    catalog === 'all' || catalogLabels.includes(catalog) ? catalog : (catalogLabels[0] ?? 'all');
  const needle = query.trim().toLowerCase();
  const visibleChannels =
    manifest?.channels.filter((c) => {
      const inCatalog = activeCatalog === 'all' || c.catalog === activeCatalog;
      const named = !needle || c.name.toLowerCase().includes(needle);
      return inCatalog && named;
    }) ?? [];
  const channelGroups =
    activeCatalog === 'all'
      ? [
          ...catalogLabels.map((label) => ({
            label,
            items: visibleChannels.filter((c) => c.catalog === label),
          })),
          {
            label: 'Other',
            items: visibleChannels.filter((c) => !catalogLabels.includes(c.catalog)),
          },
        ].filter((g) => g.items.length > 0)
      : [{ label: activeCatalog, items: visibleChannels }].filter((g) => g.items.length > 0);

  const openChannel = (c: ListedChannel) => {
    setErr(null);
    setPendingId(c.id);
    void p.bridge
      .readChannelStreams(readUrl, c.id, c.type)
      .then((t) => setTriage({ channel: c, t }))
      .catch((e: unknown) => setErr(errText(e)))
      .finally(() => setPendingId(null));
  };

  const readManifest = (raw: string) => {
    const target = raw.trim();
    const v = validateManifestUrl(target);
    if (v) {
      setErr(v);
      return;
    }
    setManUrl(target);
    void run(async () => {
      const read = await p.bridge.readManifest(target);
      setReadUrl(target);
      setManifest(read);
      setTriage(null);
      setQuery('');
      setAdded(new Set());
      setCatalog(read.catalogs[0] ? catalogLabel(read.catalogs[0]) : 'all');
    });
  };

  const saveAddon = () => {
    if (!manifest) return;
    const entry = { name: manifest.name.trim() || 'Add-on', url: readUrl };
    const next = [entry, ...saved.filter((a) => a.url !== entry.url)].slice(0, 20);
    void run(async () => {
      await p.bridge.saveSettings({ savedAddons: next });
      setSaved(next);
    });
  };

  const removeSaved = (url: string) => {
    const next = saved.filter((a) => a.url !== url);
    void run(async () => {
      await p.bridge.saveSettings({ savedAddons: next });
      setSaved(next);
    });
  };

  const markAdded = (key: string) => {
    setAdded((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  return (
    <Dialog
      labelledBy="src-title"
      onClose={p.onClose}
      className="sources"
      initialFocus="#src-url, #src-man, #src-host"
    >
      <div className="panel-head">
        <div>
          <h2 id="src-title">Sources</h2>
          <p>EndZone ships with no sources. Everything here was added by you.</p>
        </div>
        <button className="x" onClick={p.onClose} aria-label="Close sources">
          Close <kbd>Esc</kbd>
        </button>
      </div>

      <div className="tabs" role="tablist" aria-label="Add a source">
        {(
          [
            ['url', 'Stream URL'],
            ['addon', 'Add-on manifest'],
            ['tuner', 'Local tuner'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`pane-${id}`}
            onClick={() => {
              setTab(id);
              setErr(null);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'url' && (
        <form
          className="form"
          id="pane-url"
          role="tabpanel"
          aria-labelledby="tab-url"
          onSubmit={(e) => {
            e.preventDefault();
            const v = validateHttpUrl(url);
            if (v) {
              setErr(v);
              return;
            }
            void run(async () => {
              update(await p.bridge.addStreamUrl(url, hint.trim() || null));
              setUrl('');
              setHint('');
            });
          }}
        >
          <label htmlFor="src-url">
            Stream URL <span>HLS (.m3u8) or HTTP</span>
          </label>
          <div className="row">
            <input
              id="src-url"
              type="url"
              placeholder="https://example.com/live/index.m3u8"
              autoComplete="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={!!err}
              aria-describedby={err ? 'src-err' : undefined}
            />
            <button className="btn primary" type="submit" disabled={busy}>
              Add to tile {nextTile}
            </button>
          </div>
          <label htmlFor="src-hint">
            Channel label <span>optional · used to match the tile to a game</span>
          </label>
          <input
            id="src-hint"
            type="text"
            value={hint}
            onChange={(e) => setHint(e.target.value)}
            placeholder="e.g. Ch 4.1"
          />
        </form>
      )}

      {tab === 'addon' && (
        <div className="form addon-browser" id="pane-addon" role="tabpanel" aria-labelledby="tab-addon">
          <div className="saved-addons">
            <span>Saved add-ons</span>
            {saved.length === 0 ? (
              <p className="hint">
                Read a manifest, then save it. Saved add-ons stay on this computer so you can open them again.
              </p>
            ) : (
              <ul>
                {saved.map((a) => (
                  <li key={a.url}>
                    <button type="button" className="btn" disabled={busy} onClick={() => readManifest(a.url)}>
                      {a.name}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      aria-label={`Remove ${a.name}`}
                      onClick={() => removeSaved(a.url)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <label htmlFor="src-man">
            Add-on manifest URL <span>ends in /manifest.json</span>
          </label>
          <div className="row">
            <input
              id="src-man"
              type="url"
              placeholder="https://addons.example.net/my-channels/manifest.json"
              autoComplete="off"
              value={manUrl}
              onChange={(e) => setManUrl(e.target.value)}
            />
            <button className="btn" disabled={busy} onClick={() => readManifest(manUrl)}>
              Read manifest
            </button>
          </div>
          {manifest && (
            <div className="manifest-ok" role="status">
              <b>Manifest read</b> · {manifest.name} · {manifest.catalogs.length} catalog
              {manifest.catalogs.length === 1 ? '' : 's'} · {manifest.channels.length} channels
              <button
                type="button"
                className="btn"
                disabled={busy || saved.some((a) => a.url === manUrl.trim())}
                onClick={saveAddon}
              >
                {saved.some((a) => a.url === manUrl.trim()) ? 'Saved' : 'Save add-on'}
              </button>
              {manifest.catalogs.length === 0 && (
                <span className="manifest-empty">
                  No live catalogs. Movie and series catalogs are skipped.
                </span>
              )}
              <details>
                <summary>What EndZone uses</summary>
                <ul>
                  {manifest.handling.map((h) => (
                    <li key={h.text} className={h.supported ? 'ok' : 'no'}>
                      {h.text}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          {manifest && catalogLabels.length > 0 && (
            <div className="catalog-picks" role="group" aria-label="Catalogs from this add-on">
              {catalogLabels.length > 1 && (
                <button
                  type="button"
                  aria-pressed={activeCatalog === 'all'}
                  onClick={() => {
                    setCatalog('all');
                    setTriage(null);
                  }}
                >
                  All
                  <span className="n">{manifest.channels.length}</span>
                </button>
              )}
              {manifest.catalogs.map((c) => {
                const label = catalogLabel(c);
                const count = manifest.channels.filter((ch) => ch.catalog === label).length;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={activeCatalog === label}
                    onClick={() => {
                      setCatalog(label);
                      setTriage(null);
                    }}
                  >
                    {label}
                    <span className="n">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
          {manifest && !triage && (
            <>
              <label htmlFor="src-find">
                Filter <span>channel name</span>
              </label>
              <input
                id="src-find"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter this catalog"
              />
              <div className="pick-scroll">
                {channelGroups.length === 0 ? (
                  <p className="empty-note">Nothing in this catalog matches.</p>
                ) : (
                  channelGroups.map((g) => (
                    <section key={g.label} className="pick-group" aria-label={g.label}>
                      {activeCatalog === 'all' && <h3>{g.label}</h3>}
                      <ul className="pick-grid">
                        {g.items.map((c) => {
                          const wasAdded = [...added].some((key) => key.startsWith(`${c.id}:`));
                          const hit = matchGame(`${c.name} ${c.description ?? ''}`, p.games);
                          return (
                            <li key={`${c.catalog}:${c.id}`}>
                              <button
                                type="button"
                                className="pick-card"
                                aria-busy={pendingId === c.id}
                                disabled={pendingId !== null}
                                onClick={() => openChannel(c)}
                              >
                                <b>{c.name}</b>
                                <small>
                                  {pendingId === c.id
                                    ? 'Loading sources'
                                    : wasAdded
                                      ? 'Added'
                                      : 'Show sources'}
                                  {hit
                                    ? ` · ${sportLabel(hit.sport)} ${hit.away.abbr}–${hit.home.abbr}`
                                    : c.role === 'channel'
                                      ? ' · sports channel'
                                      : ''}
                                </small>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))
                )}
              </div>
            </>
          )}
          {triage && (
            <section className="source-board" aria-label={`Sources for ${triage.channel.name}`}>
              <div className="source-head">
                <button type="button" className="btn" onClick={() => setTriage(null)}>
                  Channels
                </button>
                <div>
                  <h3>{triage.channel.name}</h3>
                  <p>{triage.channel.catalog}</p>
                </div>
              </div>
              {triage.t.accepted.length === 0 && triage.t.ignored.length === 0 ? (
                <p className="empty-note">This channel has no sources.</p>
              ) : (
                <div className="pick-scroll">
                  <ul className="pick-grid">
                    {triage.t.accepted.map((a, i) => {
                      const key = `${triage.channel.id}:${i}`;
                      const done = added.has(key);
                      return (
                        <li key={key} className="source-card">
                          <b>{a.label}</b>
                          <small>
                            {a.handledAs}
                            {a.notWebReady ? ' · may need mpv' : ''}
                          </small>
                          <button
                            type="button"
                            className="btn primary"
                            disabled={busy || done}
                            onClick={() =>
                              void run(async () => {
                                update(
                                  await p.bridge.addAddonStream(
                                    readUrl,
                                    triage.channel.id,
                                    triage.channel.name,
                                    i,
                                    triage.channel.type,
                                  ),
                                );
                                markAdded(key);
                              })
                            }
                          >
                            {done ? 'Added' : `Add to tile ${nextTile}`}
                          </button>
                        </li>
                      );
                    })}
                    {triage.t.ignored.map(([label, reason], i) => (
                      <li key={`i${i}`} className="source-card is-ignored">
                        <b>{label}</b>
                        <small>{reason.replace(/_/g, ' ')} · ignored</small>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {tab === 'tuner' && (
        <div className="form" id="pane-tuner" role="tabpanel" aria-labelledby="tab-tuner">
          <label htmlFor="src-host">
            Antenna tuner <span>IP address or host on your network</span>
          </label>
          <div className="row">
            <input
              id="src-host"
              type="text"
              placeholder="192.168.1.50"
              value={host}
              onChange={(e) => setHost(e.target.value)}
            />
            <button
              className="btn"
              disabled={busy || !host.trim()}
              onClick={() => void run(async () => setChannels(await p.bridge.readTuner(host.trim())))}
            >
              Read lineup
            </button>
          </div>
          <label htmlFor="src-m3u">
            M3U playlist <span>paste your own lineup</span>
          </label>
          <textarea
            id="src-m3u"
            rows={3}
            value={m3u}
            onChange={(e) => setM3u(e.target.value)}
            placeholder="#EXTM3U"
          />
          <div className="row">
            <button
              className="btn"
              disabled={busy || !m3u.trim()}
              onClick={() => void run(async () => setChannels(await p.bridge.importM3u(m3u)))}
            >
              Import playlist
            </button>
          </div>
          {channels.length > 0 && (
            <ul className="src-list" aria-label="Lineup">
              {channels.map((c) => (
                <li key={c.url}>
                  <span>
                    {c.number ? `ch ${c.number} · ` : ''}
                    {c.name}
                    {c.hd ? ' · HD' : ''}
                  </span>
                  <button
                    className="btn"
                    disabled={busy || c.drm}
                    title={c.drm ? 'Copy-protected channel: not playable' : undefined}
                    onClick={() => void run(async () => update(await p.bridge.addChannel(c)))}
                  >
                    {c.drm ? 'Protected' : 'Add'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {err && (
        <p className="form err" id="src-err" role="alert">
          {err}
        </p>
      )}

      <p className="auth">
        <b>Only add sources you’re authorized to use.</b> EndZone never bypasses DRM; protected services open
        in their own window and the director only focuses, mutes and resizes them.
      </p>

      <h3>
        Your sources <span>{state.sources.length} added</span>
      </h3>
      {state.sources.length === 0 ? (
        <p className="empty-note">No sources yet. EndZone doesn’t include any; add one above.</p>
      ) : (
        <ul className="src-list">
          {state.sources.map((s) => (
            <li key={s.id}>
              <span>
                {s.label}
                <small style={{ display: 'block', color: 'var(--mut)' }}>{s.origin}</small>
              </span>
              <button
                className="btn ghost"
                onClick={() => void run(async () => update(await p.bridge.removeSource(s.id)))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <h3>
        Tiles{' '}
        <span>{p.mode === 'demo' ? 'demo graphics · ' : ''}break detection &amp; stream delay per tile</span>
      </h3>
      <TileTable tiles={p.tiles} games={p.games} onNudge={p.onNudgeDelay} onFollow={p.onFollowPicture} />
      <p className="hint">
        Stream delay is how far the picture sits behind the data, up to 10 minutes. On a decoded stream,
        EndZone reads the on-screen game clock and sets the delay from it, so a score or a red zone counts
        only once it is on screen. A corner mark or scorebug means the game is on. A bar along the bottom edge
        does not, so a commercial still dims the tile. Hold keeps a delay you set yourself. Provider windows
        stay data-only.
      </p>

      <div className="panel-foot">
        <label className="chk">
          <input type="checkbox" disabled checked={false} readOnly /> Import add-ons from an account{' '}
          <em>off · explicit sign-in, later</em>
        </label>
      </div>
    </Dialog>
  );
}
