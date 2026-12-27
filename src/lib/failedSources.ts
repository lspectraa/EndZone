/**
 * Session memory of streams that failed for a game (ez-061).
 *
 * `fail()` on a tile only skipped addresses within one open. Reopening the same game later
 * in the slate could pick the same dead source. This map lasts for the session, keyed by
 * game plus source id and address, and is cleared when the game ends or leaves the slate,
 * when that source starts playing, and when its Settings › Sources entry passes a manual Check.
 */

/** How long a failure stays remembered if the game is still on the slate. */
export const FAILED_SOURCE_TTL_MS = 10 * 60 * 1000;

export interface FailedSource {
  gameId: string;
  sourceId: string;
  address: string;
  /** Settings › Sources entry that owns this channel, when known. */
  entryId: string;
  at: number;
}

export interface SourceCheckRef {
  id: string;
  address: string;
  host: string;
  /** Channel ids that belong to this entry (`src-1`, `cat:ent-1:…`). */
  channelIds?: readonly string[];
  /** Hosts of those channels, which often differ from the playlist or add-on host. */
  channelHosts?: readonly string[];
}

const failed = new Map<string, FailedSource>();
/** Channel id → Settings › Sources entry id. */
const sourceEntry = new Map<string, string>();
/** Sources seen on a game this session, so failed ones can be ranked last. */
const noted = new Map<string, { id: string; url: string }[]>();

function keyOf(gameId: string, sourceId: string, address: string): string {
  return `${gameId}\0${sourceId}\0${address}`;
}

function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return '';
  }
}

function alive(row: FailedSource, now: number): boolean {
  return now - row.at < FAILED_SOURCE_TTL_MS;
}

function findRow(gameId: string, sourceId: string, address: string, now: number): FailedSource | undefined {
  for (const row of failed.values()) {
    if (!alive(row, now) || row.gameId !== gameId) continue;
    if (sourceId && row.sourceId === sourceId) return row;
    if (address && row.address === address) return row;
  }
  return undefined;
}

/** Remember which Settings entry owns these channel ids. */
export function bindSourceEntries(entryId: string, sourceIds: readonly string[]): void {
  if (!entryId) return;
  for (const id of sourceIds) {
    if (id) sourceEntry.set(id, entryId);
  }
}

/** Remember a source that was offered for this game, for ranking. */
export function noteGameSource(gameId: string, sourceId: string, address: string): void {
  if (!gameId || (!sourceId && !address)) return;
  const list = noted.get(gameId) ?? [];
  if (!list.some((s) => (sourceId && s.id === sourceId) || (address && s.url === address))) {
    list.push({ id: sourceId, url: address });
    noted.set(gameId, list);
  }
}

/** Sources noted for this game, failed ones last. */
export function notedSourcesForGame(gameId: string): { id: string; url: string }[] {
  return [...(noted.get(gameId) ?? [])];
}

/**
 * Remember that this source failed for this game.
 * An existing live record keeps its original timestamp so a skip does not refresh the TTL.
 */
export function rememberFailedSource(
  gameId: string,
  sourceId: string,
  address: string,
  now = Date.now(),
  entryId = '',
): void {
  if (!gameId || (!sourceId && !address)) return;
  const existing = findRow(gameId, sourceId, address, now);
  if (existing) return;
  const owner = entryId || (sourceId ? (sourceEntry.get(sourceId) ?? '') : '');
  failed.set(keyOf(gameId, sourceId, address), {
    gameId,
    sourceId,
    address,
    entryId: owner,
    at: now,
  });
}

/** True when this game already failed on this source id or address. */
export function failedForGame(
  gameId: string,
  sourceId: string,
  address: string,
  now = Date.now(),
): boolean {
  if (!gameId) return false;
  return findRow(gameId, sourceId, address, now) != null;
}

/** Failed candidates last; relative order inside each group is unchanged. */
export function rankFailedLast<T>(
  gameId: string,
  items: readonly T[],
  idOf: (item: T) => string,
  addressOf: (item: T) => string = () => '',
  now = Date.now(),
): T[] {
  const ok: T[] = [];
  const bad: T[] = [];
  for (const item of items) {
    if (failedForGame(gameId, idOf(item), addressOf(item), now)) bad.push(item);
    else ok.push(item);
  }
  return [...ok, ...bad];
}

/** Drop every failure remembered for this game. */
export function clearFailedForGame(gameId: string): void {
  for (const [k, row] of failed) {
    if (row.gameId === gameId) failed.delete(k);
  }
  noted.delete(gameId);
}

/** This source started playing for the game: forget its failure. */
export function clearFailedPlayback(gameId: string, sourceId: string, address: string): void {
  if (!gameId) return;
  for (const [k, row] of failed) {
    if (row.gameId !== gameId) continue;
    if ((sourceId && row.sourceId === sourceId) || (address && row.address === address)) {
      failed.delete(k);
    }
  }
}

/**
 * A source passed a manual Check: forget its failures for every game.
 * Matches the entry id, bound channel ids, the entry address, or a channel/entry host.
 */
export function clearFailedForSource(entry: SourceCheckRef): void {
  const ids = new Set(entry.channelIds ?? []);
  const hosts = new Set(
    [entry.host, ...(entry.channelHosts ?? [])].filter((h) => h.length > 0),
  );
  if (entry.id) {
    for (const [sourceId, owner] of sourceEntry) {
      if (owner === entry.id) ids.add(sourceId);
    }
  }
  for (const [k, row] of failed) {
    if (entry.id && (row.entryId === entry.id || row.sourceId === entry.id)) {
      failed.delete(k);
      continue;
    }
    if (row.sourceId && ids.has(row.sourceId)) {
      failed.delete(k);
      continue;
    }
    if (entry.address && row.address === entry.address) {
      failed.delete(k);
      continue;
    }
    const host = hostOf(row.address);
    if (host && hosts.has(host)) failed.delete(k);
  }
}

/**
 * Keep failures only for games still on the slate and not yet ended.
 * `ended` is true for a final, postponed, or cancelled game.
 */
export function pruneFailedSlate(
  games: readonly { id: string; status?: string }[],
  now = Date.now(),
): void {
  const live = new Set(
    games.filter((g) => g.status !== 'final' && g.status !== 'postponed').map((g) => g.id),
  );
  for (const [k, row] of failed) {
    if (!live.has(row.gameId) || !alive(row, now)) failed.delete(k);
  }
  for (const id of noted.keys()) {
    if (!live.has(id)) noted.delete(id);
  }
}

/** Tests: empty the session map. */
export function resetFailedSources(): void {
  failed.clear();
  sourceEntry.clear();
  noted.clear();
}

/** Tests: the stored failure time, or null. */
export function failedAt(gameId: string, sourceId: string, address: string, now = Date.now()): number | null {
  return findRow(gameId, sourceId, address, now)?.at ?? null;
}
