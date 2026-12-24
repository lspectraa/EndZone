import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ClipSourcePref, ClipSourceStatus } from '../types';
import {
  CLIP_NAME_MAX,
  MAX_CLIP_SOURCES,
  PREVIEW_CLIP_PRESETS,
  PREVIEW_CLIP_SOURCES,
  clipSourceLine,
  clipSourceName,
  clipSourceUrl,
  clipSuggestions,
} from './clipSources';

const core = (file: string) =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../crates/endzone-core/src', file), 'utf8');
const source = (over: Partial<ClipSourcePref> = {}): ClipSourcePref => ({
  id: 'PLfictional-one',
  label: '',
  enabled: true,
  ...over,
});
const status = (over: Partial<ClipSourceStatus> = {}): ClipSourceStatus => ({
  id: 'PLfictional-one',
  title: 'Placeholder reel',
  state: 'working',
  reason: null,
  lastOkAt: 1,
  clips: 9,
  ...over,
});

describe('the preview’s copy of the core’s clip channels', () => {
  it('has the same channels, names and order, and the same ones on', () => {
    const rows = [...core('clips/presets.rs').matchAll(/^ {4}(starts|offered)\("([^"]+)", "([^"]+)",/gm)];
    expect(rows.length).toBeGreaterThan(6);
    expect(PREVIEW_CLIP_PRESETS).toEqual(rows.map(([, , id, label]) => ({ id, label })));
    expect(PREVIEW_CLIP_SOURCES).toEqual(
      rows.filter(([, how]) => how === 'starts').map(([, , id, label]) => ({ id, label, enabled: true })),
    );
  });

  it('has the same limits', () => {
    const session = core('session.rs');
    expect(session).toContain(`MAX_CLIP_SOURCES: usize = ${MAX_CLIP_SOURCES};`);
    expect(session).toContain(`label: clean_label(&c.label, ${CLIP_NAME_MAX}),`);
  });
});

describe('a clip channel’s row', () => {
  it('goes by the user’s name, then its own title, then its id', () => {
    expect(clipSourceName(source({ label: 'Mine' }), status())).toBe('Mine');
    expect(clipSourceName(source({ label: ' ' }), status())).toBe('Placeholder reel');
    expect(clipSourceName(source())).toBe('PLfictional-one');
  });

  it('says what it is and how its last read went', () => {
    expect(clipSourceLine(source())).toBe('Playlist · Not read yet');
    expect(clipSourceLine(source({ id: 'UCfictional' }), status())).toBe('Channel · 9 clips');
    expect(clipSourceLine(source(), status({ clips: 1 }))).toBe('Playlist · 1 clip');
    expect(clipSourceLine(source(), status({ clips: 0 }))).toBe('Playlist · No clips right now');
    expect(clipSourceLine(source(), status({ state: 'failing', reason: 'No answer' }))).toBe(
      'Playlist · No answer. EndZone will try again.',
    );
    expect(clipSourceLine(source({ enabled: false }), status())).toBe('Playlist · Off');
  });

  it('links to its page on YouTube', () => {
    expect(clipSourceUrl('UCfictional')).toBe('https://www.youtube.com/channel/UCfictional');
    expect(clipSourceUrl('PLa&b')).toBe('https://www.youtube.com/playlist?list=PLa%26b');
  });
});

it('suggests the channels that are not in the list', () => {
  const all = clipSuggestions(PREVIEW_CLIP_PRESETS, []);
  expect(all).toEqual(PREVIEW_CLIP_PRESETS);
  const rest = clipSuggestions(PREVIEW_CLIP_PRESETS, PREVIEW_CLIP_SOURCES);
  expect(rest.map((p) => p.label)).toContain('ESPN');
  expect(rest.some((p) => PREVIEW_CLIP_SOURCES.some((s) => s.id === p.id))).toBe(false);
});
