import { describe, expect, it } from 'vitest';
import type { SourceEntry } from '../types';
import { sourcesLine } from './sourcesText';

const entry = (over: Partial<SourceEntry>): SourceEntry => ({
  id: 'e',
  kind: 'playlist',
  kindLabel: 'Playlist',
  name: 'Home lineup',
  enabled: true,
  rank: 1,
  address: 'https://lists.example.com/home.m3u',
  host: 'lists.example.com',
  carries: '',
  status: 'working',
  reason: '',
  lastChecked: null,
  channelCount: 0,
  hiddenCount: 0,
  skipped: 0,
  groups: [],
  catalogsOff: [],
  headers: [],
  version: '',
  ...over,
});
const line = (...entries: Partial<SourceEntry>[]) =>
  sourcesLine({ sources: [], entries: entries.map(entry) });

describe('the phone’s Sources card (ez-033)', () => {
  it('counts what works and the channels it brings', () => {
    expect(line({ channelCount: 6 }, { kind: 'addon', channelCount: 9, hiddenCount: 1 })).toBe(
      '2 connected · 14 channels',
    );
    expect(line({ channelCount: 1 })).toBe('1 connected · 1 channel');
  });

  it('says that a source fails before how many channels there are', () => {
    expect(line({ channelCount: 6 }, { status: 'failing', channelCount: 3 })).toBe('1 connected · 1 failing');
    expect(line({ status: 'failing' })).toBe('1 added · 1 failing');
  });

  it('leaves out a source that is off, and does not call a stream link a channel', () => {
    expect(line({ channelCount: 6 }, { enabled: false, status: 'failing', channelCount: 40 })).toBe(
      '1 connected · 6 channels',
    );
    expect(line({ kind: 'stream_link', channelCount: 1 })).toBe('1 connected');
  });

  it('calls nothing connected that was not checked', () => {
    expect(line({ status: 'unchecked', channelCount: 6 })).toBe('1 added · 6 channels');
    expect(line({ enabled: false })).toBe('1 added');
  });

  it('with none, says that EndZone brings none', () => {
    expect(line()).toBe('None added · EndZone ships with none');
    expect(sourcesLine({ sources: [] })).toBe('None added · EndZone ships with none');
  });
});
