import { describe, expect, it } from 'vitest';
import {
  groupOf,
  PAGE_NAME,
  PAGE_SECTION,
  pageAbove,
  pageOfSection,
  SETTINGS_GROUPS,
  settingsPage,
  type SettingsPage,
} from './settingsPages';

const PAGES = Object.keys(PAGE_NAME) as SettingsPage[];

describe('the phone’s Settings pages (ez-033)', () => {
  it('are the design’s six groups, in its order', () => {
    expect(SETTINGS_GROUPS.map((g) => `${g.n} ${g.title}`)).toEqual([
      '01 General',
      '02 Live & Scores',
      '03 Multiview',
      '04 Playback',
      '05 Notifications',
      '06 About',
    ]);
  });

  it('each page is in one group, or has its own way in', () => {
    const listed = SETTINGS_GROUPS.flatMap((g) => g.pages);
    expect(new Set(listed).size).toBe(listed.length);
    // Sources has its card on the list; the director's other settings open from Multiview.
    expect(PAGES.filter((p) => !listed.includes(p))).toEqual(['sources', 'dir']);
    expect(SETTINGS_GROUPS.find((g) => g.title === 'About')?.pages).toEqual(['about', 'diag']);
    expect(SETTINGS_GROUPS.find((g) => g.title === 'Multiview')?.pages).toEqual(['director', 'mult']);
    expect(pageAbove('dir')).toBe('director');
    for (const p of PAGES.filter((x) => x !== 'dir')) expect(pageAbove(p), p).toBeNull();
  });

  it('every shared section is on the phone, but not the one with the desktop player’s switch', () => {
    expect(Object.values(PAGE_SECTION).sort()).toEqual(
      ['src', 'fav', 'news', 'data', 'time', 'dir', 'mult', 'delay', 'diag'].sort(),
    );
    // A link in a shared section leads to where the phone has it.
    for (const [page, section] of Object.entries(PAGE_SECTION)) expect(pageOfSection(section)).toBe(page);
    expect(pageOfSection('brk')).toBe('look');
    expect(pageOfSection('upd')).toBe('about');
  });

  it('a preview link opens a page by its name, the old names too', () => {
    expect(settingsPage('delay')).toBe('delay');
    expect(settingsPage('diag')).toBe('diag');
    expect(settingsPage('brk')).toBe('look');
    expect(settingsPage('upd')).toBe('about');
    expect(settingsPage('nope')).toBeNull();
    // Baseball had a page until ez-089. A link to it opens the list.
    expect(settingsPage('bb')).toBeNull();
    expect(settingsPage(null)).toBeNull();
    expect(groupOf('delay')?.title).toBe('Playback');
    expect(groupOf('sources')).toBeUndefined();
  });
});
