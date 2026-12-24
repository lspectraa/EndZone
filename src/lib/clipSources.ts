/**
 * The clip channels and playlists in Settings › News & clips (ez-028): the words, the names and
 * the list rules. The shell reads the feeds; nothing here touches the network.
 */
import type { ClipPreset, ClipSourcePref, ClipSourceStatus } from '../types';

/** As the core's `MAX_CLIP_SOURCES`; a longer list is cut on save. */
export const MAX_CLIP_SOURCES = 20;
/** As the core's label limit. */
export const CLIP_NAME_MAX = 40;

/**
 * The browser preview's copy of the core's table (`crates/endzone-core/src/clips/presets.rs`);
 * the app gets the table from the shell. `clipSources.test.ts` compares the two.
 */
const PRESETS: readonly [id: string, label: string, startsOn: boolean][] = [
  ['UCzRWWsFjqHk1an4OnVPsl9g', 'ESPN College Football', true],
  ['UCXn8eue3paGXJyI5UDQIyWg', 'NFL on NBC', true],
  ['UCof87GfHWnB9ycCDuzCPclQ', 'FOX College Hoops', true],
  ['UCWJ2lWNubArHWmf3FIHbfcQ', 'NBA', true],
  ['UCqFMzb-4AUf6WAIbl132QKA', 'NHL', true],
  ['UCoLrcjPV5PbUrUyXq5mjc_A', 'MLB', true],
  ['UCG5qGWdu8nIRZqJ_GgDwQ-w', 'Premier League', true],
  ['UCqZQlzSHbVJrwrn5XvzrzcA', 'NBC Sports', false],
  ['UCja8sZ2T4ylIqjggA1Zuukg', 'CBS Sports', false],
  ['UCiWLfSweyRNmLpgEHekhoAg', 'ESPN', false],
  ['UCwNqHDsnBCKT-olwJwIFyfg', 'FOX Sports', false],
  ['UCET00YnetHT7tOpu12v8jxg', 'CBS Sports Golazo', false],
  ['UCKjEtnnXEHsXE9IvCb92V7g', 'March Madness', false],
];

export const PREVIEW_CLIP_PRESETS: ClipPreset[] = PRESETS.map(([id, label]) => ({ id, label }));
export const PREVIEW_CLIP_SOURCES: ClipSourcePref[] = PRESETS.filter(([, , on]) => on).map(([id, label]) => ({
  id,
  label,
  enabled: true,
}));

export const CLIP_SOURCES_TEXT = {
  title: 'Clip channels',
  intro:
    'Highlights on Live come from these YouTube channels and playlists. No key or account needed. Turn one off, rename it, or add your own.',
  demo: 'The demo shows its own made-up clips. These are read once live scores are on (Settings › Data).',
  none: 'No clip channels. Add one below, or press a suggestion.',
  field: 'YouTube channel or playlist link',
  placeholder: 'youtube.com/@channel',
  add: 'Add',
  checking: 'Checking…',
  anyway: 'Add anyway',
  saveAnyway: 'Save anyway',
  suggested: 'Suggested',
  hint: 'Paste a link, an @name, or an id. Some leagues, the NFL’s own channel among them, only let their videos play on YouTube; those clips offer Open in browser instead.',
  full: `You can have up to ${MAX_CLIP_SOURCES} clip channels. Remove one first.`,
  keyIntro:
    'Optional: clips work without one. With your own YouTube Data API key, EndZone reads the channels above through the API, and uses their public feeds if the key is refused.',
  removeKey: 'Remove key',
} as const;

export const isPlaylist = (id: string): boolean => !id.startsWith('UC');

/** The source's own page on YouTube. */
export function clipSourceUrl(id: string): string {
  const safe = encodeURIComponent(id);
  return isPlaylist(id)
    ? `https://www.youtube.com/playlist?list=${safe}`
    : `https://www.youtube.com/channel/${safe}`;
}

/** The user's name for it, else its own title, else its id. */
export function clipSourceName(source: ClipSourcePref, status?: ClipSourceStatus): string {
  return source.label.trim() || status?.title.trim() || source.id;
}

/** "Channel · 9 clips". */
export function clipSourceLine(source: ClipSourcePref, status?: ClipSourceStatus): string {
  const kind = isPlaylist(source.id) ? 'Playlist' : 'Channel';
  const how = () => {
    if (!source.enabled) return 'Off';
    switch (status?.state) {
      case 'failing':
        return `${status.reason ?? 'Couldn’t be read'}. EndZone will try again.`;
      case 'working':
        return status.clips === 0
          ? 'No clips right now'
          : `${status.clips} clip${status.clips === 1 ? '' : 's'}`;
      default:
        return 'Not read yet';
    }
  };
  return `${kind} · ${how()}`;
}

/** Presets that are not in the list, in the table's order. */
export function clipSuggestions(
  presets: readonly ClipPreset[],
  sources: readonly ClipSourcePref[],
): ClipPreset[] {
  return presets.filter((p) => !sources.some((s) => s.id === p.id));
}
