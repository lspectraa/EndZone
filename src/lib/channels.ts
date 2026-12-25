import type { GameView, LinearChannel, TileView } from '../types';
import { CHANNEL_SCHEDULE_SOURCE } from './liveConfig';
import { statusOf } from './liveFilters';

/** Lowercase, punctuation and spaces removed. */
export function normalizeNet(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function boundaryPrefix(full: string, prefix: string): boolean {
  const f = full.trim().toLowerCase();
  const p = prefix.trim().toLowerCase();
  if (!p || !f.startsWith(p)) return false;
  if (f.length === p.length) return true;
  return /[^a-z0-9]/.test(f.charAt(p.length));
}

function namesMatch(broadcast: string, channel: string): boolean {
  if (!normalizeNet(broadcast) || !normalizeNet(channel)) return false;
  // Case-insensitive, on a token boundary. "Harbor" matches "Harbor Network".
  // "Harbor 2" does not match "Harbor2": collapsing spaces would hide that.
  return boundaryPrefix(broadcast, channel) || boundaryPrefix(channel, broadcast);
}

/** Games whose feed broadcasts name this channel, exactly or as a token-boundary prefix. */
export function gamesOnChannel(ch: Pick<LinearChannel, 'name'>, games: readonly GameView[]): GameView[] {
  if (CHANNEL_SCHEDULE_SOURCE === 'off') return [];
  return games.filter((g) => (g.broadcasts ?? []).some((name) => namesMatch(name, ch.name)));
}

function isBreak(g: GameView): boolean {
  return g.breakState === 'break' || g.breakState === 'halftime' || g.breakState === 'intermission';
}

/** The live game (preferring one not in a break) and the earliest game still to start. */
export function nowNext(
  ch: Pick<LinearChannel, 'name'>,
  games: readonly GameView[],
): { now?: GameView; next?: GameView } {
  if (CHANNEL_SCHEDULE_SOURCE === 'off') return {};
  const mine = gamesOnChannel(ch, games);
  const live = mine.filter((g) => statusOf(g) === 'live');
  const now = live.find((g) => !isBreak(g)) ?? live[0];
  const later = mine
    .filter((g) => statusOf(g) === 'later')
    .slice()
    .sort((a, b) => (a.startsAt ?? Number.POSITIVE_INFINITY) - (b.startsAt ?? Number.POSITIVE_INFINITY));
  return { now, next: later[0] };
}

export type ChannelStatus = 'live' | 'later' | 'none' | 'unknown';

/** `unknown` when the schedule source is off, or when no game today names this channel. */
export function channelStatus(ch: Pick<LinearChannel, 'name'>, games: readonly GameView[]): ChannelStatus {
  if (CHANNEL_SCHEDULE_SOURCE === 'off') return 'unknown';
  const mine = gamesOnChannel(ch, games);
  if (mine.length === 0) return 'unknown';
  if (mine.some((g) => statusOf(g) === 'live')) return 'live';
  if (mine.some((g) => statusOf(g) === 'later')) return 'later';
  return 'none';
}

/**
 * A generic family label: the add-on description when it has one, otherwise the name with a
 * trailing digit or plus stripped ("Harbor 2" → "Harbor"). No network table.
 */
export function familyOf(ch: Pick<LinearChannel, 'name' | 'description'>): string {
  const desc = ch.description?.trim();
  if (desc) return desc;
  const stripped = ch.name.replace(/\s*(\d+|\+)\s*$/u, '').trim();
  return stripped || ch.name;
}

/** Which channel this is, across the saved add-ons. */
export function channelKey(ch: LinearChannel): string {
  return `ch:${ch.manifestUrl}:${ch.id}`;
}

/**
 * The tile a channel plays on, or null. A stream is saved under its channel's name, and the core
 * takes two sources with one name (letters and digits) for the same channel (`saved_source_id`), so
 * the tile's source name says which channel it is. `sourceId`: the source a card opened, for a
 * listing that was saved under its game's title instead.
 */
export function channelTile(
  ch: Pick<LinearChannel, 'name'>,
  tiles: readonly Pick<TileView, 'index' | 'source'>[],
  sourceId?: string,
): number | null {
  const name = normalizeNet(ch.name);
  const opened = sourceId ? tiles.find((t) => t.source?.id === sourceId) : undefined;
  const named = () => tiles.find((t) => name !== '' && normalizeNet(t.source?.detail ?? '') === name);
  return (opened ?? named())?.index ?? null;
}

/**
 * The studio light on a channel's card (ez-030): a hue and a saturation from its name (FNV-1a), so
 * a channel keeps its colour between runs and on every device.
 */
export function channelLight(name: string): { hue: number; sat: number } {
  let h = 0x811c9dc5;
  for (const c of name.trim().toLowerCase()) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return { hue: h % 360, sat: 42 + ((h >>> 9) % 21) };
}

/** The message once a channel card's Multiview button has a tile (`addedText` is a game's). */
export function channelAddedText(ch: Pick<LinearChannel, 'name'>, tile: number): string {
  return `${ch.name} added · tile ${tile + 1}`;
}
