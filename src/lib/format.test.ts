import { vi } from 'vitest';
import { BrowserBridge } from '../bridge/browser';
import { cleanSportPath, validateHttpUrl, validateManifestUrl } from '../bridge';
import { webPlayable } from '../players';
import { baseballGame, game, liveBrk, pflCard, tile, ufcCard } from '../test/fixtures';
import {
  ballX,
  dateText,
  gameName,
  gameOff,
  kickoffLabel,
  matchup,
  mmss,
  ordinal,
  sportLabel,
  tileAriaLabel,
  wpPercents,
} from './format';

const timeText = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

describe('format helpers', () => {
  it('maps the scoreboard spot to a 0–100 field position from the away goal', () => {
    expect(ballX(game('a', { situationLabel: '1st & Goal · IWS 4', possession: 'away' }))).toBe(96);
    expect(ballX(game('a', { situationLabel: '2nd & 7 · CWT 38', possession: 'away' }))).toBe(38);
    expect(ballX(game('a', { situationLabel: '3rd & 4 · 50', possession: 'home' }))).toBe(50);
    expect(ballX(game('a', { situationLabel: '', possession: null }))).toBe(50);
  });

  it('makes one formatter for a kind of text, and a new one in another time zone', () => {
    const how: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
    const at = new Date(2026, 10, 16, 19, 5, 0).getTime();
    const made = vi.spyOn(Intl, 'DateTimeFormat');
    const zone = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(420);
    const text = dateText(how, at);
    expect([text, dateText(how, at + 60_000)]).toEqual([at, at + 60_000].map((ms) => timeText(ms)));
    expect(made).toHaveBeenCalledTimes(1);
    zone.mockReturnValue(0);
    dateText(how, at);
    expect(made).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it('writes a start time in the local timezone, and the date when it is another day', () => {
    const now = new Date(2026, 10, 16, 12, 0, 0).getTime();
    const today = new Date(2026, 10, 16, 19, 5, 0).getTime();
    const later = new Date(2026, 10, 18, 19, 5, 0).getTime();
    const timeOf = (ms: number) =>
      new Intl.DateTimeFormat(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(ms));
    const dayOf = (ms: number) =>
      new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      }).format(new Date(ms));
    expect(kickoffLabel(today, now)).toBe(timeOf(today));
    expect(kickoffLabel(later, now)).toBe(`${dayOf(later)} · ${timeOf(later)}`);
    expect(kickoffLabel(null, now)).toBe('Time TBD');
  });

  it('formats clocks and win probability', () => {
    expect(mmss(38)).toBe('0:38');
    expect(mmss(611)).toBe('10:11');
    expect(wpPercents(game('a', { homeWp: 0.35 }))).toEqual({ away: 65, home: 35 });
    expect(wpPercents(game('a', { homeWp: null }))).toBeNull();
  });

  it('builds tile labels with state, featured and audio', () => {
    expect(tileAriaLabel(tile(0, 'a', { featured: true, audible: true }), game('a'))).toBe(
      'Tile 1: Coldwater Tech 17, Ironwood State 20, live, featured, audio on',
    );
    expect(tileAriaLabel(tile(2, 'a'), undefined)).toBe('Tile 3: no game assigned');
    expect(tileAriaLabel(tile(0, 'a'), game('a', { status: 'final' }))).toContain('final');
  });

  it('says a kept final is still streaming, with audio when R11 gives it sound', () => {
    const kept = tile(0, 'a', {
      kept: true,
      audible: true,
      brk: { ...liveBrk, state: 'final', muted: true },
    });
    expect(tileAriaLabel(kept, game('a', { status: 'final' }))).toBe(
      'Tile 1: Coldwater Tech 17, Ironwood State 20, final, still streaming, audio on',
    );
  });

  it('names a fight card by its own name, and its tile by the bout it is at', () => {
    expect([matchup(game('a')), gameName(game('a'))]).toEqual([
      'CWT–IWS',
      'Coldwater Tech at Ironwood State',
    ]);
    expect([matchup(pflCard()), gameName(pflCard())]).toEqual([
      'PFL Port Alder',
      'PFL Port Alder: Vance vs. Adeyemi',
    ]);
    const t = tile(6, 'demo-ufc');
    const name = 'Tile 7: UFC 900: Alder vs. Marchetti';
    expect(tileAriaLabel(t, ufcCard('round'))).toBe(`${name}, live, R2 3:14, Okonkwo vs. Carvalho`);
    const gap = { ...t, brk: { ...liveBrk, state: 'intermission' as const } };
    expect(tileAriaLabel(gap, ufcCard('gap'))).toBe(
      `${name}, in an intermission, muted, Up next, Lindqvist vs. Papadimitriou`,
    );
    expect(tileAriaLabel(t, ufcCard('hidden'))).toBe(`${name}, live`);
    expect(tileAriaLabel(t, ufcCard('final'))).toBe(`${name}, final`);
  });
});

describe('baseball words', () => {
  it('says the inning, outs, count and runners, and the score', () => {
    const g = baseballGame('b');
    expect(tileAriaLabel(tile(0, 'b'), g)).toBe(
      'Tile 1: Ember Ridge 3, Lakeshire 2, live, bottom of the 8th, 1 out, 2 balls 1 strike, runners on 2nd and 3rd',
    );
    expect(tileAriaLabel(tile(0, 'b', { featured: true }), g)).toBe(
      'Tile 1: Ember Ridge 3, Lakeshire 2, live, bottom of the 8th, 1 out, 2 balls 1 strike, runners on 2nd and 3rd, featured',
    );
  });

  it('covers empty and loaded bases, a full count and the top half', () => {
    const empty = baseballGame(
      'b',
      { period: 1, clockLabel: 'Top 1st' },
      { half: 'top', outs: 0, balls: 0, strikes: 0, onSecond: false, onThird: false },
    );
    expect(tileAriaLabel(tile(0, 'b'), empty)).toContain(
      'top of the 1st, 0 outs, 0 balls 0 strikes, bases empty',
    );
    const loaded = baseballGame(
      'b',
      { period: 11 },
      { outs: 2, balls: 3, strikes: 2, onFirst: true, onSecond: true, onThird: true },
    );
    expect(tileAriaLabel(tile(0, 'b'), loaded)).toContain(
      'bottom of the 11th, 2 outs, 3 balls 2 strikes, bases loaded',
    );
    const one = baseballGame(
      'b',
      {},
      { onSecond: false, onThird: false, onFirst: true, strikes: 1, balls: 1 },
    );
    expect(tileAriaLabel(tile(0, 'b'), one)).toContain('1 ball 1 strike, runner on 1st');
  });

  it('names doubleheaders, delays and postponements', () => {
    const dh = baseballGame('b', {}, { doubleheaderGame: 2 });
    expect(tileAriaLabel(tile(0, 'b'), dh)).toMatch(/runners on 2nd and 3rd, game 2 of a doubleheader$/);
    const wet = baseballGame('b', { status: 'delayed', clockLabel: 'DELAY' });
    expect(tileAriaLabel(tile(0, 'b', { brk: { ...liveBrk, state: 'delay' } }), wet)).toBe(
      'Tile 1: Ember Ridge 3, Lakeshire 2, in a weather delay, muted',
    );
    const ppd = baseballGame('b', { status: 'postponed', clockLabel: 'PPD' });
    expect(tileAriaLabel(tile(0, 'b', { brk: { ...liveBrk, state: 'final' } }), ppd)).toBe(
      'Tile 1: Ember Ridge 3, Lakeshire 2, postponed',
    );
  });

  it('labels the sport, ordinals and the delay state', () => {
    expect(sportLabel('baseball')).toBe('MLB');
    expect(sportLabel('college_basketball')).toBe("NCAA Men's Basketball");
    expect(sportLabel('soccer')).toBe('Premier League');
    expect(sportLabel('mma')).toBe('MMA');
    expect(gameOff('delay')).toBe(true);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
    ]);
  });
});

describe('scoreboard path validation (client mirror of the core rules)', () => {
  it('trims slashes and spaces and accepts letters, digits, dashes and underscores', () => {
    expect(cleanSportPath('  /diamond/pro_league-2/ ')).toEqual({ path: 'diamond/pro_league-2' });
  });

  it('refuses empty, dot and parent segments, schemes and other characters', () => {
    for (const bad of ['', ' / ', '../x', 'a/./b', 'a//b', 'https://example.org/x', 'a b', 'a?b=1', 'a.b']) {
      expect(cleanSportPath(bad)).toHaveProperty('error');
    }
  });
});

describe('URL validation (client mirror of the core rules)', () => {
  it('accepts http(s) and refuses other schemes', () => {
    expect(validateHttpUrl('https://stream.example.org/a.m3u8')).toBeNull();
    expect(validateHttpUrl('magnet:?xt=urn:btih:0')).toMatch(/Only http/);
    expect(validateHttpUrl('javascript:alert(1)')).toMatch(/Only http/);
    expect(validateHttpUrl('  ')).toBe('Enter a URL');
    expect(validateManifestUrl('https://addons.example.net/x/manifest.json')).toBeNull();
    expect(validateManifestUrl('https://addons.example.net/x')).toMatch(/manifest\.json/);
  });

  it('knows which URLs the webview can play', () => {
    expect(webPlayable('https://stream.example.org/live/index.m3u8')).toBe(true);
    expect(webPlayable('http://192.168.1.50:5004/auto/v4.1')).toBe(false);
    expect(webPlayable('http://relay.example.org/ch.ts?x=1')).toBe(false);
  });
});

describe('BrowserBridge (preview)', () => {
  it('starts with no sources and keeps secrets desktop-only', async () => {
    const b = new BrowserBridge();
    expect((await b.listSources()).sources).toEqual([]);
    await expect(b.setSecret()).rejects.toThrow(/desktop app/);
    await expect(b.saveSource({ kind: 'stream_link', address: 'ftp://x.example.org/a' })).rejects.toThrow(
      /Only http/,
    );
    const s = await b.saveSource({
      kind: 'stream_link',
      address: 'https://stream.example.org/a.m3u8',
      carries: 'Ch 4.1',
    });
    expect(s.entries?.[0]?.name).toBe('Stream link · stream.example.org');
    // Adding only saves: no tile.
    expect(s.tiles).toEqual([]);
  });

  it('detects what was pasted or dropped without fetching', async () => {
    const b = new BrowserBridge();
    expect((await b.detectSource('#EXTM3U\n#EXTINF:-1,Example\nhttps://a.example.com/1.m3u8\n')).kind).toBe(
      'm3u_text',
    );
    expect((await b.detectSource('stremio://addon.example.org/manifest.json')).kind).toBe('addon');
    expect((await b.detectSource('192.168.1.20')).kind).toBe('tuner');
    expect((await b.detectSource('https://live.example.com/a.m3u8')).kind).toBe('stream_link');
    expect((await b.detectSource('https://lists.example.com/a.m3u')).kind).toBe('playlist_url');
    expect((await b.detectSource('hello')).problem?.nextStep).toBeTruthy();
    expect((await b.detectSource('x', 'notes.txt')).kind).toBe('unknown');
  });

  it('seeds placeholder sources for captures with sources=demo', async () => {
    const b = new BrowserBridge(2000, '?sources=demo');
    const s = await b.listSources();
    expect(s.entries?.map((e) => e.kind)).toEqual(['playlist', 'addon', 'stream_link', 'tuner']);
    expect(s.entries?.some((e) => e.status === 'failing')).toBe(true);
    expect(s.entries?.[3]?.status).toBe('paused');
  });
});
