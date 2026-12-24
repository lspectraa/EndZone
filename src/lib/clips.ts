/**
 * Highlight clips in the app (ez-022): which clips can play here, the embed and outside links,
 * what the Live page shows when there is nothing to list, and the words for all of it.
 *
 * Playback is the official player only: a YouTube embed on youtube-nocookie.com, or a link that
 * opens in the browser. Nothing is downloaded or rehosted.
 */
import { validateHttpUrl } from '../bridge/types';
import type { Clip, EngineMode } from '../types';
import { ageFrom } from './newsFormat';

/** The player's origin. The app's content policy allows frames from here only. */
export const EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

export const CLIP_TEXT = {
  title: 'Clips',
  note: 'Highlights that play here, in the app.',
  phoneNote: 'tap to play',
  /** The phone player sheet's small line and title. */
  sheetKicker: 'Highlights',
  sheetTitle: 'Clip',
  /** The big word on a clip's art, where a story has its category. */
  word: 'CLIP',
  noKey: 'Clip playlists need a video API key before they can load.',
  empty: 'No clips yet. Your clip playlists are checked every 15 minutes.',
  settings: 'Open News & clips',
  outside: 'Open in browser',
  foot: 'Plays in the official YouTube player. Live sound is off while a clip is open.',
} as const;

/** Why a clip can't play here. */
export type ClipFailure =
  'demo' | 'no_video' | 'bad_id' | 'offline' | 'gone' | 'not_allowed' | 'refused' | 'timeout' | 'error';

export const CLIP_FAILURE_TEXT: Readonly<Record<ClipFailure, string>> = {
  demo: 'This is a demo clip, so there is no video behind it. With live scores on, clips come from the playlists in Settings › News & clips.',
  no_video: 'This clip came without a video the app can play.',
  bad_id: 'This clip’s video id is not valid, so the app can’t play it.',
  offline: 'You’re offline. The clip starts when the connection is back.',
  gone: 'This video was removed or made private.',
  not_allowed: 'This video isn’t available, or its owner doesn’t allow it to play outside YouTube.',
  refused: 'The YouTube player refused to play inside this app.',
  timeout: 'The YouTube player didn’t load.',
  error: 'The YouTube player couldn’t play this clip.',
};

/** Same rule as the core's `video_id_ok`: 1–64 characters of A-Z a-z 0-9 - _. */
export function videoIdOk(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

/**
 * The embed for a video id, or null when the id can't go in a URL. The person just pressed a
 * clip, so it starts by itself; `enablejsapi` lets the app hear errors and pause it.
 */
export function clipEmbedUrl(videoId: string, muted: boolean): string | null {
  if (!videoIdOk(videoId)) return null;
  const params = new URLSearchParams({ autoplay: '1', controls: '1', rel: '0', enablejsapi: '1' });
  if (muted) params.set('mute', '1');
  return `${EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}

/** Where "Open in browser" goes: the feed's own link, else the video's page. Null: nowhere. */
export function clipOutsideUrl(clip: Pick<Clip, 'url' | 'videoId'>): string | null {
  if (clip.url && validateHttpUrl(clip.url) == null) return clip.url.trim();
  if (clip.videoId && videoIdOk(clip.videoId)) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(clip.videoId)}`;
  }
  return null;
}

/** Why this clip can't start, before any player is loaded. Null: it can. */
export function clipBlocked(clip: Pick<Clip, 'videoId'>, demo: boolean, online: boolean): ClipFailure | null {
  if (!clip.videoId) return demo ? 'demo' : 'no_video';
  if (!videoIdOk(clip.videoId)) return 'bad_id';
  return online ? null : 'offline';
}

/** 48 → "0:48", 3725 → "1:02:05". Null when the feed gave no length. */
export function clipLength(secs: number): string | null {
  if (!Number.isFinite(secs) || secs < 1) return null;
  const s = Math.floor(secs);
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** "Placeholder channel · 5 min ago". */
export function clipLine(clip: Pick<Clip, 'channel' | 'at'>, now: number): string {
  return [clip.channel.trim(), ageFrom(now, clip.at)].filter(Boolean).join(' · ');
}

/** The spoken name of a clip card. */
export function clipName(clip: Pick<Clip, 'title' | 'channel' | 'durationSecs'>): string {
  return [`Play clip: ${clip.title}`, clipLength(clip.durationSecs), clip.channel.trim()]
    .filter(Boolean)
    .join(', ');
}

/** What the Clips section shows. `hidden`: clips aren't set up, so there is no section. */
export type ClipStrip = 'list' | 'no_key' | 'empty' | 'hidden';

export function clipStrip(from: {
  clips: readonly Clip[];
  mode: EngineMode;
  playlists: readonly string[];
  keyHint: string;
}): ClipStrip {
  if (from.clips.length > 0) return 'list';
  if (from.mode === 'demo' || from.playlists.length === 0) return 'hidden';
  return from.keyHint === 'not set' ? 'no_key' : 'empty';
}

/** The clip on screen, with the list as it was when it opened: new clips don't move it. */
export interface OpenClip {
  clips: readonly Clip[];
  id: string;
}
