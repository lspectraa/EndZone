import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import { validateHttpUrl, validateManifestUrl } from '../bridge';
import type {
  EngineMode,
  GameView,
  ManifestRead,
  SourcesState,
  StreamTriage,
  TileView,
  TunerChannel,
} from '../types';
import { Dialog } from './Dialog';

type Tab = 'url' | 'addon' | 'tuner';

interface Props {
  bridge: Bridge;
  mode: EngineMode;
  tiles: TileView[];
  games: GameView[];
  onClose: () => void;
  onNudgeDelay: (tile: number, deltaMs: number) => void;
  onSourcesChanged: (s: SourcesState) => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function TileTable({
  tiles,
  games,
  onNudge,
}: {
  tiles: TileView[];
  games: GameView[];
  onNudge: Props['onNudgeDelay'];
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
                <small>{dataOnly ? 'no frame access' : 'bug box: not drawn yet'}</small>
              </td>
              <td className="dly">
                <button
                  aria-label={`Less delay for tile ${t.index + 1}`}
                  onClick={() => onNudge(t.index, -500)}
                >
                  −
                </button>
                <span>+{(t.delayMs / 1000).toFixed(1)} s</span>
                <button
                  aria-label={`More delay for tile ${t.index + 1}`}
                  onClick={() => onNudge(t.index, 500)}
                >
                  +
                </button>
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
  const [manifest, setManifest] = useState<ManifestRead | null>(null);
  const [triage, setTriage] = useState<{ channel: { id: string; name: string }; t: StreamTriage } | null>(
    null,
  );
  const [host, setHost] = useState('');
  const [m3u, setM3u] = useState('');
  const [channels, setChannels] = useState<TunerChannel[]>([]);

  useEffect(() => {
    void p.bridge.listSources().then(setState);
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

  return (
    <Dialog labelledBy="src-title" onClose={p.onClose} initialFocus="#src-url, #src-man, #src-host">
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
        <div className="form" id="pane-addon" role="tabpanel" aria-labelledby="tab-addon">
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
            <button
              className="btn"
              disabled={busy}
              onClick={() => {
                const v = validateManifestUrl(manUrl);
                if (v) return setErr(v);
                void run(async () => {
                  setManifest(await p.bridge.readManifest(manUrl.trim()));
                  setTriage(null);
                });
              }}
            >
              Read manifest
            </button>
          </div>
          {manifest && (
            <div className="manifest-ok" role="status">
              <b>Manifest read</b> · {manifest.name} · {manifest.tvCatalogs.length} catalog
              {manifest.tvCatalogs.length === 1 ? '' : 's'} · type <code>tv</code> ·{' '}
              {manifest.channels.length} channels
              <ul>
                {manifest.handling.map((h) => (
                  <li key={h.text} className={h.supported ? 'ok' : 'no'}>
                    {h.text}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {manifest && (
            <ul className="src-list" aria-label="Channels">
              {manifest.channels.map((c) => (
                <li key={c.id}>
                  <span>{c.name}</span>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void run(async () =>
                        setTriage({ channel: c, t: await p.bridge.readChannelStreams(manUrl.trim(), c.id) }),
                      )
                    }
                  >
                    Streams…
                  </button>
                </li>
              ))}
            </ul>
          )}
          {triage && (
            <ul className="src-list" aria-label={`Streams for ${triage.channel.name}`}>
              {triage.t.accepted.map((a, i) => (
                <li key={`a${i}`}>
                  <span>
                    {a.label}
                    <small style={{ display: 'block', color: 'var(--mut)' }}>
                      {a.handledAs}
                      {a.notWebReady ? ' · may need mpv' : ''}
                    </small>
                  </span>
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () =>
                        update(
                          await p.bridge.addAddonStream(
                            manUrl.trim(),
                            triage.channel.id,
                            triage.channel.name,
                            i,
                          ),
                        ),
                      )
                    }
                  >
                    Add
                  </button>
                </li>
              ))}
              {triage.t.ignored.map(([label, reason], i) => (
                <li key={`i${i}`} style={{ color: 'var(--mut)' }}>
                  <span>{label}</span>
                  <span>{reason.replace(/_/g, ' ')} · ignored</span>
                </li>
              ))}
            </ul>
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
      <TileTable tiles={p.tiles} games={p.games} onNudge={p.onNudgeDelay} />

      <div className="panel-foot">
        <label className="chk">
          <input type="checkbox" disabled checked={false} readOnly /> Import add-ons from an account{' '}
          <em>off · explicit sign-in, later</em>
        </label>
        <button className="btn" disabled title="The one-time scorebug calibration isn’t built yet">
          Draw scorebug box…
        </button>
      </div>
    </Dialog>
  );
}
