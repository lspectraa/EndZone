import { useEffect, useState } from 'react';
import type { Bridge } from '../bridge';
import { cleanSportPath, validateHttpUrl } from '../bridge';
import type { EspnSportPath, ExtraBoardSport, GameView, Settings, TileView } from '../types';
import { favoriteGroups, favoriteKey, teamsFromGames, type FavoriteTeam } from '../lib/favorites';
import { Dialog } from './Dialog';

interface Props {
  bridge: Bridge;
  settings: Settings;
  games?: GameView[];
  tiles?: TileView[];
  reducedMotion?: boolean;
  onChange: (s: Settings) => void;
  onClose: () => void;
  onNudgeDelay?: (tile: number, deltaMs: number) => void;
  onFollowPicture?: (tile: number, follow: boolean) => void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const BOARD_SPORTS: [ExtraBoardSport, string][] = [
  ['pro_football', 'Pro football'],
  ['hockey', 'Hockey'],
  ['pro_basketball', 'Pro basketball'],
  ['baseball', 'Baseball'],
];

/**
 * Extra scoreboards for the ESPN adapter: a sport and a path the user types. Rows are drafts
 * until every typed path is valid; a row with no path yet is kept here and not saved.
 */
function ExtraBoards({ saved, onSave }: { saved: EspnSportPath[]; onSave: (rows: EspnSportPath[]) => void }) {
  const [rows, setRows] = useState<EspnSportPath[]>(() => saved.map((r) => ({ ...r })));
  const [errs, setErrs] = useState<(string | null)[]>([]);
  const commit = (next: EspnSportPath[]) => {
    setRows(next);
    const clean: EspnSportPath[] = [];
    const found = next.map((r) => {
      if (!r.path.trim()) return null;
      const v = cleanSportPath(r.path);
      if ('error' in v) return v.error;
      clean.push({ sport: r.sport, path: v.path });
      return null;
    });
    setErrs(found);
    if (found.some(Boolean)) return;
    const same =
      clean.length === saved.length &&
      clean.every((r, i) => r.sport === saved[i]?.sport && r.path === saved[i]?.path);
    if (!same) onSave(clean);
  };
  const edit = (i: number, patch: Partial<EspnSportPath>) =>
    rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
  return (
    <div className="boards" role="group" aria-labelledby="set-boards">
      <span className="lbl" id="set-boards">
        Extra scoreboards <span>college football is built in</span>
      </span>
      <p className="hint">
        Favorited sports are polled on their own. EndZone ships none of these paths; type one, written as
        “sport/league”, only for a board that list does not cover.
      </p>
      {rows.length > 0 && (
        <ul className="board-list">
          {rows.map((r, i) => {
            const n = i + 1;
            const errId = `set-board-err-${i}`;
            return (
              <li key={i}>
                <div className="row board-row">
                  <select
                    aria-label={`Sport for scoreboard ${n}`}
                    value={r.sport}
                    onChange={(e) => commit(edit(i, { sport: e.target.value }))}
                  >
                    {BOARD_SPORTS.map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label={`Scoreboard path ${n}`}
                    placeholder="sport/league"
                    spellCheck={false}
                    autoComplete="off"
                    value={r.path}
                    aria-invalid={errs[i] ? true : undefined}
                    aria-describedby={errs[i] ? errId : undefined}
                    onChange={(e) => setRows(edit(i, { path: e.target.value }))}
                    onBlur={() => commit(rows)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commit(rows);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn ghost"
                    aria-label={`Remove scoreboard ${n}`}
                    onClick={() => {
                      setErrs((x) => x.filter((_, k) => k !== i));
                      commit(rows.filter((_, k) => k !== i));
                    }}
                  >
                    Remove
                  </button>
                </div>
                {errs[i] && (
                  <p className="err" id={errId} role="alert">
                    {errs[i]}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={() => setRows([...rows, { sport: 'baseball', path: '' }])}
        >
          Add scoreboard
        </button>
      </div>
    </div>
  );
}

function FavoriteTeams({
  games,
  saved,
  onToggle,
}: {
  games: GameView[];
  saved: FavoriteTeam[];
  onToggle: (team: FavoriteTeam, on: boolean) => void;
}) {
  const groups = teamsFromGames(games);
  for (const team of saved) {
    const label =
      groups.find((g) => g.sportId === team.sport)?.label ??
      (team.sport ? team.sport.replaceAll('_', ' ') : 'Saved');
    let group = groups.find((g) => g.sportId === (team.sport || 'saved'));
    if (!group) {
      group = { sportId: team.sport || 'saved', label, teams: [] };
      groups.push(group);
    }
    if (!group.teams.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(team.sport, team.id))) {
      group.teams.unshift(team);
    }
  }
  if (groups.length === 0) {
    return <p className="hint">Teams on the scoreboard show up here. Star one on the home page too.</p>;
  }
  return (
    <div className="fav-teams">
      {groups.map((group) => (
        <fieldset key={group.sportId}>
          <legend>{group.label}</legend>
          <ul>
            {group.teams.map((team) => {
              const on = saved.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(team.sport, team.id));
              return (
                <li key={favoriteKey(team.sport, team.id)}>
                  <label className="chk">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => onToggle(team, on)}
                    />
                    {team.abbr ? `${team.abbr} · ` : ''}
                    {team.name}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}

export function SettingsPanel({ bridge, settings: s, games = [], onChange, onClose }: Props) {
  const [cfbdKey, setCfbdKey] = useState('');
  const [ytKey, setYtKey] = useState('');
  const [feedLabel, setFeedLabel] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [playlist, setPlaylist] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [dwell, setDwell] = useState(String(s.minDwellS));
  useEffect(() => setDwell(String(s.minDwellS)), [s.minDwellS]);
  const commitDwell = () => {
    const n = Math.min(120, Math.max(5, Number(dwell) || s.minDwellS));
    setDwell(String(n));
    if (n !== s.minDwellS) void save({ minDwellS: n });
  };

  const save = async (patch: Partial<Settings>) => {
    setErr(null);
    try {
      onChange(await bridge.saveSettings(patch));
    } catch (e) {
      setErr(errText(e));
    }
  };
  const saveSecret = async (kind: 'cfbd' | 'youtube', value: string, clear: () => void) => {
    setErr(null);
    try {
      onChange(await bridge.setSecret(kind, value));
      clear();
    } catch (e) {
      setErr(errText(e));
    }
  };

  return (
    <Dialog labelledBy="set-title" onClose={onClose}>
      <div className="panel-head">
        <div>
          <h2 id="set-title">Settings</h2>
          <p>Stored locally on this computer. Keys are never shown again or logged.</p>
        </div>
        <button className="x" onClick={onClose} aria-label="Close settings">
          Close <kbd>Esc</kbd>
        </button>
      </div>

      <section className="form" aria-labelledby="set-data">
        <h3 id="set-data">Data</h3>
        <span className="lbl">Score data source</span>
        <Seg
          label="Score data source"
          value={s.dataAdapter}
          options={[
            ['demo', 'Demo (fictional)'],
            ['cfbd', 'CollegeFootballData'],
            ['espn', 'ESPN site API'],
          ]}
          onChange={(v) => {
            if (v === 'espn' && !s.espnPersonalUseAck) {
              setErr('Confirm the personal-use notice below to enable the ESPN adapter.');
              return;
            }
            void save({ dataAdapter: v });
          }}
        />
        <label htmlFor="set-cfbd">
          CollegeFootballData API key <span>{s.cfbdKeyHint}</span>
        </label>
        <div className="row">
          <input
            id="set-cfbd"
            type="password"
            autoComplete="off"
            value={cfbdKey}
            onChange={(e) => setCfbdKey(e.target.value)}
            placeholder="Paste your own key"
          />
          <button
            className="btn"
            disabled={!cfbdKey.trim()}
            onClick={() => void saveSecret('cfbd', cfbdKey, () => setCfbdKey(''))}
          >
            Save key
          </button>
        </div>
        <p className="hint">
          Live play-by-play needs a paid CFBD tier; the scoreboard is polled once for all games.
        </p>
        <label className="chk">
          <input
            type="checkbox"
            checked={s.espnPersonalUseAck}
            onChange={(e) =>
              void save({
                espnPersonalUseAck: e.target.checked,
                ...(e.target.checked || s.dataAdapter !== 'espn' ? {} : { dataAdapter: 'demo' as const }),
              })
            }
          />
          ESPN site API adapter: personal use only. It’s undocumented and the provider’s terms of use restrict
          automated access. Off by default. When it’s on, the college football scoreboard is built in; pro
          football, hockey, basketball and baseball use scoreboards you add below.
        </label>
        <ExtraBoards saved={s.espnSportPaths ?? []} onSave={(rows) => void save({ espnSportPaths: rows })} />
      </section>

      <section className="form" aria-labelledby="set-fav">
        <h3 id="set-fav">Favorites</h3>
        <p className="hint">
          Star the sports you follow. Pick teams from the scoreboard, grouped by sport. A game gets a stream
          when you press Watch.
        </p>
        <div className="fav-groups">
          {favoriteGroups().map((g) => (
            <div key={g.group} role="group" aria-label={g.group}>
              <span className="lbl">{g.group}</span>
              <div className="fav-row">
                {g.sports.map((sport) => {
                  const on = s.favoriteSports.includes(sport.id);
                  return (
                    <button
                      key={sport.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        void save({
                          favoriteSports: on
                            ? s.favoriteSports.filter((id) => id !== sport.id)
                            : [...s.favoriteSports, sport.id],
                        })
                      }
                    >
                      {sport.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <FavoriteTeams
          games={games}
          saved={s.favoriteTeams}
          onToggle={(team, on) => {
            if (!on && s.favoriteTeams.length >= 40) {
              setErr('You can star up to 40 teams');
              return;
            }
            void save({
              favoriteTeams: on
                ? s.favoriteTeams.filter((t) => favoriteKey(t.sport, t.id) !== favoriteKey(team.sport, team.id))
                : [...s.favoriteTeams, team],
            });
          }}
        />
      </section>

      <section className="form" aria-labelledby="set-dir">
        <h3 id="set-dir">Director</h3>
        <label htmlFor="set-sens">
          Sensitivity <span>{s.sensitivity} · 1 calm … 7 twitchy</span>
        </label>
        <input
          id="set-sens"
          type="range"
          min={1}
          max={7}
          step={1}
          value={s.sensitivity}
          onChange={(e) => void save({ sensitivity: Number(e.target.value) })}
        />
        <label htmlFor="set-dwell">
          Minimum dwell <span>seconds before the director may cut again</span>
        </label>
        <input
          id="set-dwell"
          type="number"
          min={5}
          max={120}
          value={dwell}
          onChange={(e) => setDwell(e.target.value)}
          onBlur={commitDwell}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitDwell();
            }
          }}
        />
        <label className="chk">
          <input
            type="checkbox"
            checked={s.redZoneLock}
            onChange={(e) => void save({ redZoneLock: e.target.checked })}
          />
          Red-zone lock: don’t cut away mid-drive in the red zone
        </label>
        <span className="lbl">When the featured game goes to break</span>
        <Seg
          label="When the featured game goes to break"
          value={s.featuredBreakPolicy}
          options={[
            ['swap_to_next_best', 'Swap in the next-best game'],
            ['hold_slate', 'Hold a “back after break” slate'],
          ]}
          onChange={(v) => void save({ featuredBreakPolicy: v })}
        />
        <span className="lbl">Pinning a tile</span>
        <Seg
          label="Pinning a tile"
          value={s.pinMode}
          options={[
            ['pause_for_tile', 'Pauses the director for that tile'],
            ['turn_director_off', 'Turns the director off'],
          ]}
          onChange={(v) => void save({ pinMode: v })}
        />
      </section>

      <section className="form" aria-labelledby="set-baseball">
        <h3 id="set-baseball">Baseball</h3>
        <label className="chk">
          <input
            type="checkbox"
            checked={s.baseballNoHitWatch}
            onChange={(e) => void save({ baseballNoHitWatch: e.target.checked })}
          />
          No-hit watch: feature late no-hit and perfect-game bids
        </label>
        <label className="chk">
          <input
            type="checkbox"
            checked={s.baseballPitchingChangeBreaks}
            onChange={(e) => void save({ baseballPitchingChangeBreaks: e.target.checked })}
          />
          Pitching changes are breaks: dim a tile when a new pitcher warms up mid-inning
        </label>
      </section>

      <section className="form" aria-labelledby="set-brk">
        <h3 id="set-brk">Breaks &amp; display</h3>
        <span className="lbl">Tiles in break</span>
        <Seg
          label="Tiles in break"
          value={s.breakPresentation}
          options={[
            ['dim', 'Dim in place'],
            ['collapse', 'Collapse to a bar'],
          ]}
          onChange={(v) => void save({ breakPresentation: v })}
        />
        <label className="chk">
          <input
            type="checkbox"
            checked={s.spoilerFree}
            onChange={(e) => void save({ spoilerFree: e.target.checked })}
          />
          Spoiler-free (beta): hide scores and win probability in the grid and ticker
        </label>
        <label className="chk">
          <input
            type="checkbox"
            checked={s.useMpvForTuners}
            onChange={(e) => void save({ useMpvForTuners: e.target.checked })}
          />
          Use mpv for MPEG-TS tuner streams (experimental, separate window)
        </label>
      </section>

      <section className="form" aria-labelledby="set-news">
        <h3 id="set-news">News &amp; clips</h3>
        <p className="hint">EndZone bundles no feeds or channels. Headlines and clips link out.</p>
        {s.newsFeeds.length > 0 && (
          <ul className="src-list">
            {s.newsFeeds.map((f) => (
              <li key={f.url}>
                <span>{f.label}</span>
                <button
                  className="btn ghost"
                  onClick={() => void save({ newsFeeds: s.newsFeeds.filter((x) => x.url !== f.url) })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <input
            type="text"
            aria-label="Feed label"
            placeholder="Label"
            value={feedLabel}
            onChange={(e) => setFeedLabel(e.target.value)}
          />
          <input
            type="url"
            aria-label="RSS feed URL"
            placeholder="https://news.example.org/feed.xml"
            value={feedUrl}
            onChange={(e) => setFeedUrl(e.target.value)}
          />
          <button
            className="btn"
            onClick={() => {
              const v = validateHttpUrl(feedUrl);
              if (v) return setErr(v);
              void save({
                newsFeeds: [...s.newsFeeds, { label: feedLabel.trim() || 'Feed', url: feedUrl.trim() }],
              });
              setFeedLabel('');
              setFeedUrl('');
            }}
          >
            Add feed
          </button>
        </div>
        <label htmlFor="set-yt">
          Video API key <span>{s.youtubeKeyHint} · for clip playlists</span>
        </label>
        <div className="row">
          <input
            id="set-yt"
            type="password"
            autoComplete="off"
            value={ytKey}
            onChange={(e) => setYtKey(e.target.value)}
          />
          <button
            className="btn"
            disabled={!ytKey.trim()}
            onClick={() => void saveSecret('youtube', ytKey, () => setYtKey(''))}
          >
            Save key
          </button>
        </div>
        <div className="row">
          <input
            type="text"
            aria-label="Clip playlist or channel id"
            placeholder="Playlist or channel id"
            value={playlist}
            onChange={(e) => setPlaylist(e.target.value)}
          />
          <button
            className="btn"
            disabled={!/^[A-Za-z0-9_-]{10,64}$/.test(playlist.trim())}
            onClick={() => {
              void save({ clipPlaylists: [...s.clipPlaylists, playlist.trim()] });
              setPlaylist('');
            }}
          >
            Add playlist
          </button>
        </div>
        {s.clipPlaylists.length > 0 && (
          <p className="hint">{s.clipPlaylists.length} playlist(s) configured.</p>
        )}
      </section>

      {err && (
        <p className="form err" role="alert">
          {err}
        </p>
      )}
    </Dialog>
  );
}
