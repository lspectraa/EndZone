/**
 * Session memory of streams that failed for a game (ez-061).
 *
 * `fail()` on a tile only skipped addresses within one open. Reopening the same game later
 * in the slate could pick the same dead source. This map lasts for the session, keyed by
 * game plus source id and address, and is cleared when the game ends or leaves the slate,
 * and when that source passes a manual Check.
 */

/** How long a failure stays remembered if the game is still on the slate. */
export const FAILED_SOURCE_TTL_MS = 10 * 60 * 1000;

export interface FailedSource {
  gameId: string;
  sourceId: string;
  address: string;
  at: number;
}

export interface SourceCheckRef {
  id: string;
  address: string;
  host: string;
}

const failed = new Map<string, FailedSource>();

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

/** Remember that this source failed for this game. */
export function rememberFailedSource(
  gameId: string,
  sourceId: string,
  address: string,
  now = Date.now(),
): void {
  if (!gameId || (!sourceId && !address)) return;
  failed.set(keyOf(gameId, sourceId, address), { gameId, sourceId, address, at: now });
}

/** True when this game already failed on this source id or address. */
export function failedForGame(
  gameId: string,
  sourceId: string,
  address: string,
  now = Date.now(),
): boolean {
  if (!gameId) return false;
  for (const row of failed.values()) {
    if (!alive(row, now) || row.gameId !== gameId) continue;
    if (sourceId && row.sourceId === sourceId) return true;
    if (address && row.address === address) return true;
  }
  return false;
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
}

/**
 * A source passed a manual Check: forget its failures for every game.
 * Matches the entry id, the entry address, or a stream whose host is the entry host.
 */
export function clearFailedForSource(entry: SourceCheckRef): void {
  for (const [k, row] of failed) {
    if (row.sourceId === entry.id) {
      failed.delete(k);
      continue;
    }
    if (entry.address && row.address === entry.address) {
      failed.delete(k);
      continue;
    }
    if (entry.host && hostOf(row.address) === entry.host) failed.delete(k);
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
}

/** Tests: empty the session map. */
export function resetFailedSources(): void {
  failed.clear();
}
