import type {
  AddonInfo,
  ChannelView,
  DetectedKind,
  EntryChange,
  EntryKind,
  FoundStream,
  SaveSourceRequest,
  SourceEntry,
  SourcePreview,
  SourcesState,
  TestVerdict,
} from '../types';
import { BridgeError } from './types';

/**
 * Settings › Sources for the in-browser demo driver (dev, tests, screenshots). The real rules
 * live in the Rust core (`sources/entries.rs`, `sources/detect.rs`); this is a small stand-in so
 * the section can be explored without the shell. It never fetches: an address is only
 * classified by its shape, and Check / Test answer from the host name. Placeholder data only.
 */

interface DemoChannel {
  id: string;
  name: string;
  group: string;
  url: string;
  carries: string;
}

interface DemoEntry extends Omit<SourceEntry, 'rank' | 'channelCount' | 'hiddenCount' | 'groups' | 'host'> {
  channels: DemoChannel[];
  hidden: Set<string>;
  groupsOff: Set<string>;
}

export interface DemoGame {
  id: string;
  away: string;
  home: string;
}

const KIND_LABEL: Record<EntryKind, string> = {
  playlist: 'Playlist',
  addon: 'Add-on',
  stream_link: 'Stream link',
  tuner: 'Antenna tuner',
};

export const UNDO_MS = 10_000;

function hostOf(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return address;
  }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Minimal `#EXTINF` reader, the same shape as the core's `parse_m3u`. */
export function parseM3u(text: string): {
  channels: { name: string; url: string; group: string }[];
  skipped: number;
} {
  const channels: { name: string; url: string; group: string }[] = [];
  let skipped = 0;
  let pending: { name: string; group: string } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#EXTM3U')) continue;
    if (line.startsWith('#EXTINF:')) {
      if (pending) skipped++;
      const rest = line.slice(8);
      const comma = rest.lastIndexOf(',');
      const group = /group-title="([^"]*)"/.exec(rest)?.[1] ?? '';
      pending = { name: (comma >= 0 ? rest.slice(comma + 1) : '').trim() || 'Channel', group };
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!pending) continue;
    if (/^https?:\/\/[^\s/]+/i.test(line)) channels.push({ ...pending, url: line });
    else skipped++;
    pending = null;
  }
  if (pending) skipped++;
  return { channels, skipped };
}

function isLocalHost(host: string): boolean {
  return (
    /^(10|127)\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.lan')
  );
}

function unknown(reason: string, nextStep: string): SourcePreview {
  return {
    kind: 'unknown',
    address: '',
    host: '',
    name: '',
    checks: [],
    playlist: null,
    problem: { reason, nextStep },
    addon: null,
  };
}

function playlistPreview(text: string, name: string): SourcePreview {
  const { channels, skipped } = parseM3u(text);
  const groups: { name: string; count: number }[] = [];
  for (const c of channels) {
    const g = c.group || 'No group';
    const row = groups.find((x) => x.name === g);
    if (row) row.count++;
    else groups.push({ name: g, count: 1 });
  }
  const checks = [
    channels.length
      ? { ok: true, text: `${plural(channels.length, 'channel')} in ${plural(groups.length, 'group')}` }
      : { ok: false, text: 'No playable channels' },
  ];
  if (skipped) checks.push({ ok: false, text: `${plural(skipped, 'line')} skipped (no usable address)` });
  return {
    kind: 'm3u_text',
    address: '',
    host: '',
    name,
    checks,
    playlist: {
      channels: channels.length,
      skipped,
      protected: 0,
      groups,
      first: channels.slice(0, 6).map((c) => c.name),
    },
    problem: channels.length
      ? null
      : {
          reason: 'The playlist has no channels EndZone can play.',
          nextStep:
            'Check that each channel line is followed by an http:// or https:// address, then paste it again.',
        },
    addon: null,
  };
}

const OFFLINE = {
  reason: "The browser preview can't reach addresses.",
  nextStep: 'The desktop app reads it before saving. Choose Save anyway to keep it here.',
};

/** Shape-only detection, mirroring `detect_paste` / `detect_file` / `detect_as`. */
export function detectDemo(
  text: string,
  fileName?: string | null,
  kind?: DetectedKind | null,
): SourcePreview {
  const t = text.trim();
  if (fileName) {
    if (!/\.m3u8?$/i.test(fileName.trim()))
      return unknown(
        'Only .m3u and .m3u8 playlist files can be dropped here.',
        'Drop a playlist file, or paste its address instead.',
      );
    if (!/#EXT(M3U|INF)/.test(t))
      return unknown(
        'That file has no channels in it.',
        'Open it in a text editor: a playlist starts with #EXTM3U and has #EXTINF lines.',
      );
    return playlistPreview(t, fileName.replace(/\.[^.]+$/, '').slice(0, 80) || 'Dropped playlist');
  }
  if (!t)
    return unknown(
      'Nothing to add yet.',
      'Paste a link, an add-on address or playlist text, or drop a .m3u file.',
    );
  if (/^\s*#EXT(M3U|INF)/m.test(t)) return playlistPreview(t, 'Pasted playlist');
  if (kind === 'm3u_text')
    return unknown("That isn't playlist text.", 'Playlist text starts with #EXTM3U and has #EXTINF lines.');
  if (t.includes('\n'))
    return unknown(
      "That doesn't look like a link or a playlist.",
      'Paste one address at a time, or playlist text that starts with #EXTM3U.',
    );
  const raw = t.startsWith('stremio://') ? `https://${t.slice(10)}` : t;
  if (!raw.includes('://')) {
    const bare = /^[a-z0-9.-]+(:\d+)?$/i.test(raw) ? raw.split(':')[0] : '';
    if ((bare && isLocalHost(bare)) || kind === 'tuner')
      return found('tuner', raw, raw, 'Antenna tuner', [
        { ok: true, text: 'Address is on your home network' },
      ]);
    return unknown(
      "That doesn't look like a link or a playlist.",
      'Paste the full address starting with http:// or https://, or drop a .m3u file.',
    );
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return unknown('That address is not valid.', 'Copy the full address again and paste it here.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    return unknown(
      'Only http:// and https:// URLs are supported here',
      'Paste an address that starts with http:// or https://.',
    );
  if (u.username || u.password)
    return unknown(
      "Put the user name and password somewhere else; URLs with credentials aren't stored",
      'Remove the user name and password from the address.',
    );
  const host = u.hostname;
  const path = u.pathname.toLowerCase();
  const asKind: DetectedKind =
    kind && kind !== 'unknown'
      ? kind
      : path.endsWith('/manifest.json')
        ? 'addon'
        : path.endsWith('.m3u') || path.endsWith('/get.php') || /type=m3u/.test(u.search)
          ? 'playlist_url'
          : isLocalHost(host) && path === '/'
            ? 'tuner'
            : 'stream_link';
  if (asKind === 'addon' && !path.endsWith('/manifest.json'))
    return unknown(
      'Add-on manifest URLs end in /manifest.json',
      "Copy the add-on's install link; it ends in /manifest.json.",
    );
  const checks =
    asKind === 'addon'
      ? [{ ok: true, text: 'Address ends in /manifest.json' }]
      : asKind === 'playlist_url'
        ? [{ ok: true, text: 'Looks like a playlist address' }]
        : asKind === 'tuner'
          ? [{ ok: true, text: 'Address is on your home network' }]
          : [
              {
                ok: path.endsWith('.m3u8'),
                text: path.endsWith('.m3u8')
                  ? 'Looks like an HLS stream (.m3u8)'
                  : 'Stream type not obvious from the address',
              },
            ];
  const d = found(asKind, raw, host, asKind === 'tuner' ? 'Antenna tuner' : host, checks);
  if (asKind !== 'stream_link') d.problem = OFFLINE;
  return d;
}

function found(
  kind: DetectedKind,
  address: string,
  host: string,
  name: string,
  checks: SourcePreview['checks'],
): SourcePreview {
  return { kind, address, host, name, checks, playlist: null, problem: null, addon: null };
}

function demoVerdict(address: string): TestVerdict {
  const host = hostOf(address);
  if (host.includes('fail') || host.includes('down'))
    return {
      ok: false,
      reason: `${host} didn't answer.`,
      nextStep: 'Check your internet connection and that the source is up, then try again.',
    };
  return { ok: true, reason: 'Answers with an HLS playlist.', nextStep: '' };
}

function words(q: string): string[] {
  return q
    .toLowerCase()
    .split(/[^a-z0-9&]+/)
    .filter((w) => w.length >= 2);
}

export class DemoSources {
  private entries: DemoEntry[] = [];
  private pins = new Map<string, string>();
  private pending: { entry: DemoEntry; rank: number; expiresAt: number }[] = [];
  private nextEntry = 0;
  private nextChannel = 0;

  constructor(
    private games: () => DemoGame[],
    private now: () => number = () => Date.now(),
  ) {}

  /** `sources=demo`: a ranked list with one failing source, for the preview and captures. */
  seed(now: number) {
    const minute = 60_000;
    const g = this.games();
    const matchup = (i: number) => (g[i] ? `${g[i].away} at ${g[i].home}` : 'Example game');
    const list = this.add('playlist', 'Home lineup', 'https://lists.example.com/home.m3u', [
      ['Example Sports 1', 'Sports', matchup(1)],
      ['Example Sports 2', 'Sports', matchup(0)],
      ['Example Sports Extra', 'Sports', ''],
      ['Example News 24', 'News', ''],
      ['Example Weather', 'News', ''],
      ['Example Movies', 'Movies', ''],
    ]);
    list.status = 'working';
    list.lastChecked = now - 2 * minute;
    list.skipped = 3;
    const movies = list.channels[5];
    if (movies) list.hidden.add(movies.id);
    const addon = this.add('addon', 'Example Events add-on', 'https://addon.example.org/live/manifest.json', [
      [matchup(1), '', matchup(1)],
      [matchup(4), '', matchup(4)],
    ]);
    addon.status = 'working';
    addon.lastChecked = now - 5 * minute;
    addon.version = '1.4.0';
    const link = this.add('stream_link', 'Saturday feed', 'https://fail.example.net/game/index.m3u8', [
      ['Saturday feed', '', matchup(1)],
    ]);
    link.carries = matchup(1);
    link.status = 'failing';
    link.reason =
      "fail.example.net didn't answer. Check your internet connection and that the source is up, then try again.";
    link.lastChecked = now - 1 * minute;
    const tuner = this.add('tuner', 'Antenna tuner', '192.168.1.20', [
      ['EXMP 4.1', '', ''],
      ['EXMP 7.1', '', ''],
    ]);
    tuner.enabled = false;
    tuner.lastChecked = now - 60 * minute;
    tuner.status = 'working';
    const first = list.channels[0];
    if (g[1] && first) this.pins.set(g[1].id, first.id);
  }

  private add(kind: EntryKind, name: string, address: string, chans: [string, string, string][]): DemoEntry {
    const e: DemoEntry = {
      id: `ent-${++this.nextEntry}`,
      kind,
      kindLabel: KIND_LABEL[kind],
      name,
      enabled: true,
      address,
      carries: '',
      status: 'unchecked',
      reason: '',
      lastChecked: null,
      skipped: 0,
      catalogsOff: [],
      headers: [],
      version: '',
      channels: chans.map(([n, group, carries]) => ({
        id: `src-${++this.nextChannel}`,
        name: n,
        group,
        url: `https://cdn.example.com/${this.nextChannel}.m3u8`,
        carries,
      })),
      hidden: new Set(),
      groupsOff: new Set(),
    };
    this.entries.push(e);
    return e;
  }

  private find(id: string): DemoEntry {
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw new BridgeError('That source is no longer in the list');
    return e;
  }

  private prune() {
    const now = this.now();
    this.pending = this.pending.filter((p) => p.expiresAt > now);
  }

  state(base: SourcesState): SourcesState {
    this.prune();
    const entries: SourceEntry[] = this.entries.map((e, i) => {
      const groups: SourceEntry['groups'] = [];
      for (const c of e.channels) {
        if (!c.group) continue;
        const row = groups.find((x) => x.name === c.group);
        if (row) row.count++;
        else groups.push({ name: c.group, count: 1, on: !e.groupsOff.has(c.group) });
      }
      const needsSetup =
        e.kind === 'addon'
          ? !e.address
          : e.kind === 'playlist'
            ? !e.address && !e.channels.length
            : !e.address;
      return {
        id: e.id,
        kind: e.kind,
        kindLabel: e.kindLabel,
        name: e.name,
        enabled: e.enabled,
        rank: i + 1,
        address: e.address,
        host: e.kind === 'tuner' ? e.address : hostOf(e.address),
        carries: e.carries,
        status: !e.enabled ? 'paused' : needsSetup ? 'needs_setup' : e.status,
        reason: e.reason,
        lastChecked: e.lastChecked,
        channelCount: e.channels.length,
        hiddenCount: e.channels.filter((c) => e.hidden.has(c.id) || e.groupsOff.has(c.group)).length,
        skipped: e.skipped,
        groups,
        catalogsOff: e.catalogsOff,
        headers: e.headers,
        version: e.version,
      };
    });
    const label = (sid: string) =>
      this.entries.flatMap((e) => e.channels).find((c) => c.id === sid)?.name ?? sid;
    return {
      ...base,
      entries,
      pins: [...this.pins].map(([gameId, sourceId]) => ({ gameId, sourceId, label: label(sourceId) })),
      pending: this.pending.map((p) => ({
        entryId: p.entry.id,
        name: p.entry.name,
        channels: p.entry.channels.length,
        expiresAt: p.expiresAt,
      })),
    };
  }

  save(req: SaveSourceRequest) {
    const name = (req.name ?? '').trim();
    const now = this.now();
    let e: DemoEntry;
    switch (req.kind) {
      case 'm3u_text': {
        const { channels, skipped } = parseM3u(req.text ?? '');
        if (!channels.length) throw new BridgeError('The playlist has no channels EndZone can play');
        e = this.add(
          'playlist',
          name || 'Pasted playlist',
          '',
          channels.map((c) => [c.name, c.group, '']),
        );
        e.skipped = skipped;
        e.status = 'working';
        e.lastChecked = now;
        for (const g of req.groupsOff ?? []) e.groupsOff.add(g);
        break;
      }
      case 'playlist_url':
      case 'tuner':
      case 'addon': {
        if (!req.force && req.kind !== 'addon')
          throw new BridgeError('Check the playlist first, or choose Save anyway');
        const kind: EntryKind = req.kind === 'playlist_url' ? 'playlist' : req.kind;
        e = this.add(kind, name || KIND_LABEL[kind], (req.address ?? '').trim(), []);
        if (req.force) {
          e.status = 'failing';
          e.reason =
            req.failedReason || 'Saved without reading it. Use Check now or Refresh now when it answers.';
          e.lastChecked = now;
        }
        break;
      }
      case 'stream_link': {
        const address = (req.address ?? '').trim();
        if (!/^https?:\/\//i.test(address))
          throw new BridgeError('Only http:// and https:// URLs are supported here');
        e = this.add('stream_link', name || `Stream link · ${hostOf(address)}`, address, [
          [name || hostOf(address), '', req.carries ?? ''],
        ]);
        e.carries = req.carries ?? '';
        e.headers = req.headers ?? [];
        break;
      }
      default:
        throw new BridgeError('Pick the type first');
    }
  }

  edit(id: string, change: EntryChange) {
    const e = this.find(id);
    switch (change.type) {
      case 'enable':
        e.enabled = change.on;
        break;
      case 'rename':
        if (!change.name.trim()) throw new BridgeError('Give the source a name');
        e.name = change.name.trim().slice(0, 80);
        break;
      case 'move': {
        const from = this.entries.indexOf(e);
        const to = Math.max(0, Math.min(change.to, this.entries.length - 1));
        this.entries.splice(from, 1);
        this.entries.splice(to, 0, e);
        break;
      }
      case 'stream_link':
        if (!/^https?:\/\//i.test(change.address.trim()))
          throw new BridgeError('Only http:// and https:// URLs are supported here');
        e.address = change.address.trim();
        e.carries = change.carries;
        e.headers = change.headers.filter(([k]) => /^(referer|user-agent)$/i.test(k));
        if (change.name.trim()) e.name = change.name.trim();
        if (e.channels[0]) e.channels[0].carries = change.carries;
        if (e.status === 'failing') {
          e.status = 'unchecked';
          e.reason = '';
        }
        break;
      case 'addon_address':
        if (!/\/manifest\.json$/.test(change.address.trim()))
          throw new BridgeError('Add-on manifest URLs end in /manifest.json');
        e.address = change.address.trim();
        e.status = 'unchecked';
        e.reason = '';
        break;
      case 'hide_channels':
        for (const c of change.ids) {
          if (change.hidden) e.hidden.add(c);
          else e.hidden.delete(c);
        }
        break;
      case 'hide_group':
        for (const c of e.channels.filter((x) => x.group === change.group)) {
          if (change.hidden) e.hidden.add(c.id);
          else e.hidden.delete(c.id);
        }
        break;
      case 'group':
        if (change.on) e.groupsOff.delete(change.group);
        else e.groupsOff.add(change.group);
        break;
      case 'catalog':
        e.catalogsOff = change.on
          ? e.catalogsOff.filter((k) => k !== change.key)
          : [...new Set([...e.catalogsOff, change.key])];
        break;
      case 'rename_channel': {
        const c = e.channels.find((x) => x.id === change.channel);
        if (!c || !change.name.trim()) throw new BridgeError('Give the channel a name');
        c.name = change.name.trim().slice(0, 80);
        break;
      }
    }
  }

  remove(id: string) {
    const e = this.find(id);
    const rank = this.entries.indexOf(e);
    this.entries.splice(rank, 1);
    for (const [g, sid] of this.pins) if (e.channels.some((c) => c.id === sid)) this.pins.delete(g);
    this.pending = this.pending.filter((p) => p.entry.id !== id);
    this.pending.push({ entry: e, rank, expiresAt: this.now() + UNDO_MS });
  }

  undo(id: string) {
    this.prune();
    const i = this.pending.findIndex((p) => p.entry.id === id);
    if (i < 0) throw new BridgeError("It's too late to undo; the source was removed");
    const [p] = this.pending.splice(i, 1);
    if (p) this.entries.splice(Math.min(p.rank, this.entries.length), 0, p.entry);
  }

  channels(id: string): ChannelView[] {
    const e = this.find(id);
    return e.channels.map((c) => ({
      id: c.id,
      name: c.name,
      group: c.group,
      hidden: e.hidden.has(c.id),
      groupOff: e.groupsOff.has(c.group),
      host: hostOf(c.url),
    }));
  }

  check(id: string | null) {
    const now = this.now();
    for (const e of id ? [this.find(id)] : this.entries.filter((x) => x.enabled)) {
      if (e.kind === 'playlist' && !e.address) {
        e.status = e.channels.length ? 'working' : 'failing';
      } else {
        const v = demoVerdict(e.address.includes('://') ? e.address : `http://${e.address}`);
        e.status = v.ok ? 'working' : 'failing';
        e.reason = v.ok ? '' : `${v.reason} ${v.nextStep}`;
      }
      e.lastChecked = now;
    }
  }

  refresh(id: string) {
    const e = this.find(id);
    if (!e.address)
      throw new BridgeError(
        'This playlist was pasted or dropped, so there is no address to refresh from. Paste it again to update it.',
      );
    e.status = 'working';
    e.reason = `Refreshed: ${plural(e.channels.length, 'channel')}`;
    e.lastChecked = this.now();
  }

  findStreams(query: string): FoundStream[] {
    const w = words(query);
    if (!w.length) return [];
    const out: FoundStream[] = [];
    for (const g of this.games()) {
      const names = `${g.away} ${g.home}`.toLowerCase();
      if (!w.every((x) => names.includes(x))) continue;
      const game = `${g.away} at ${g.home}`;
      const rows: FoundStream[] = [];
      for (const e of this.entries) {
        for (const c of e.channels) {
          if (e.hidden.has(c.id) || e.groupsOff.has(c.group)) continue;
          const text = `${c.name} ${c.carries}`.toLowerCase();
          const both = text.includes(g.away.toLowerCase()) && text.includes(g.home.toLowerCase());
          if (!both) continue;
          rows.push({
            sourceId: c.id,
            entryId: e.id,
            entryName: e.name,
            entryKind: e.kind,
            entryEnabled: e.enabled,
            label: c.name,
            gameId: g.id,
            game,
            reason: c.name.toLowerCase().includes(g.away.toLowerCase())
              ? `Title names ${g.away} and ${g.home}`
              : `Channel carries ${game}`,
            pinned: this.pins.get(g.id) === c.id,
          });
        }
      }
      rows.sort((a, b) => Number(b.pinned) - Number(a.pinned));
      out.push(...rows);
    }
    for (const e of this.entries) {
      for (const c of e.channels) {
        if (out.some((f) => f.sourceId === c.id) || e.hidden.has(c.id)) continue;
        if (w.every((x) => c.name.toLowerCase().includes(x)))
          out.push({
            sourceId: c.id,
            entryId: e.id,
            entryName: e.name,
            entryKind: e.kind,
            entryEnabled: e.enabled,
            label: c.name,
            gameId: null,
            game: '',
            reason: `Name contains “${query.trim()}”`,
            pinned: false,
          });
      }
    }
    return out.slice(0, 60);
  }

  test(target: { sourceId: string } | { url: string; headers: [string, string][] }): TestVerdict {
    if ('url' in target) return demoVerdict(target.url);
    const e = this.entries.find((x) => x.channels.some((c) => c.id === target.sourceId));
    if (!e) throw new BridgeError('That stream is no longer saved');
    return demoVerdict(
      e.kind === 'stream_link' ? e.address : e.channels.find((c) => c.id === target.sourceId)!.url,
    );
  }

  pin(gameId: string, sourceId: string | null) {
    if (sourceId == null) this.pins.delete(gameId);
    else this.pins.set(gameId, sourceId);
  }

  addon(id: string): AddonInfo {
    const e = this.find(id);
    if (!e.address) throw new BridgeError("Paste the add-on's address first");
    const off = new Set(e.catalogsOff);
    const catalogs = [
      { key: 'tv/live-events', name: 'Live events', type: 'tv' },
      { key: 'tv/channels', name: 'Channels', type: 'tv' },
      { key: 'events/replays', name: 'Replays', type: 'events' },
    ].map((c) => ({ ...c, on: !off.has(c.key) }));
    return {
      name: e.name,
      version: e.version || '1.0.0',
      supportsLive: true,
      hasStreams: true,
      catalogs,
      configureUrl: e.address.replace(/\/manifest\.json$/, '/configure'),
      update: null,
    };
  }
}
