import { BrowserBridge } from '../bridge/browser';
import { validateHttpUrl, validateManifestUrl } from '../bridge';
import { webPlayable } from '../players';
import { game, tile } from '../test/fixtures';
import { ballX, mmss, tileAriaLabel, wpPercents } from './format';

describe('format helpers', () => {
  it('maps the scoreboard spot to a 0–100 field position from the away goal', () => {
    expect(ballX(game('a', { situationLabel: '1st & Goal · IWS 4', possession: 'away' }))).toBe(96);
    expect(ballX(game('a', { situationLabel: '2nd & 7 · CWT 38', possession: 'away' }))).toBe(38);
    expect(ballX(game('a', { situationLabel: '3rd & 4 · 50', possession: 'home' }))).toBe(50);
    expect(ballX(game('a', { situationLabel: '', possession: null }))).toBe(50);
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
    await expect(b.addStreamUrl('ftp://x.example.org/a', null)).rejects.toThrow(/Only http/);
    const s = await b.addStreamUrl('https://stream.example.org/a.m3u8', 'Ch 4.1');
    expect(s.sources[0]?.label).toBe('HLS stream URL · stream.example.org');
  });
});
