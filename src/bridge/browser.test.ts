import { describe, expect, it, vi } from 'vitest';
import { hasManyDays } from '../lib/groupGames';
import type { UiSnapshot } from '../types';
import {
  applyOverrides,
  audibleTile,
  BrowserBridge,
  demoTeamsIn,
  previewParams,
  type Overrides,
} from './browser';

/** A frozen browser bridge on the demo timeline plus capture switches. Frame 47: tile 5
 * (index 4) is featured with the audio, tile 2 (index 1) is in a commercial. */
async function open(query: string) {
  const b = new BrowserBridge(2000, `?frame=47&freeze=1&${query}`);
  let last: UiSnapshot | null = null;
  const stop = b.subscribe((s) => (last = s));
  await new Promise<void>((ok) => {
    const wait = () => (last ? ok() : setTimeout(wait, 5));
    wait();
  });
  return { b, snap: () => last!, stop };
}
const tile = (s: UiSnapshot, i: number) => s.tiles.find((t) => t.index === i)!;

describe('finals', () => {
  it('browser driver closes after 1:00', async () => {
    const start = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(start);
    const { b, snap, stop } = await open('t1=final');
    expect(tile(snap(), 0).closesAt).toBe(snap().now + 60_000);
    vi.spyOn(Date, 'now').mockReturnValue(start + 60_000);
    await b.command({ type: 'unpin' });
    expect(snap().tiles.some((t) => t.index === 0)).toBe(false);
    stop();
    vi.restoreAllMocks();
  });
});

describe('the preview’s demo sources', () => {
  it('are there once, also when two screens ask for them at the same time', async () => {
    const b = new BrowserBridge(2000, '?freeze=1&sources=demo');
    const [one, two] = await Promise.all([b.listSources(), b.listSources()]);
    const names = one.entries!.map((e) => e.name);
    expect(names.length).toBeGreaterThan(1);
    expect(new Set(names).size).toBe(names.length);
    expect(two.entries).toEqual(one.entries);
  });
});

describe('browser bridge audio rules (mirror of engine.rs)', () => {
  it('R1 + R6: only the featured audio tile is heard with follow on', async () => {
    const { snap, stop } = await open('');
    const s = snap();
    expect(s.audioFollow).toBe(true);
    expect(s.audioTile).toBe(s.featured);
    expect(s.tiles.filter((t) => t.audible).map((t) => t.index)).toEqual([s.featured]);
    stop();
  });

  it('R2 + R3 + R9: a break silences the audio tile and It’s back brings the sound back', async () => {
    const { b, snap, stop } = await open('audio=2');
    expect(snap().audioFollow).toBe(false);
    expect(tile(snap(), 1).brk.state).toBe('break');
    expect(tile(snap(), 1).audible).toBe(false);
    expect(snap().audioTile).toBe(1);
    await b.command({ type: 'its_back', tile: 1 });
    expect(tile(snap(), 1).audible).toBe(true);
    expect(snap().audioTile).toBe(1);
    stop();
  });

  it('commercial detection off shows a commercial as live, and back on it is a commercial again', async () => {
    const { b, snap, stop } = await open('');
    expect(tile(snap(), 1).brk.state).toBe('break');
    await b.command({ type: 'set_commercials', tile: 1, on: false });
    expect(tile(snap(), 1).breaksOff).toBe(true);
    expect(tile(snap(), 1).brk.state).toBe('live');
    expect(tile(snap(), 1).brk.muted).toBe(false);
    await b.command({ type: 'set_commercials', tile: 1, on: true });
    expect(tile(snap(), 1).breaksOff).toBe(false);
    expect(tile(snap(), 1).brk.state).toBe('break');
    stop();
  });

  it('R4: a likely break does not mute', async () => {
    const { snap, stop } = await open('t4=likely&audio=4');
    expect(tile(snap(), 3).brk.state).toBe('likely_break');
    expect(tile(snap(), 3).audible).toBe(true);
    stop();
  });

  it('a manual pick is ignored while the director is on, and works once it is off', async () => {
    const { b, snap, stop } = await open('');
    const featured = snap().featured;
    await b.command({ type: 'set_audio_tile', tile: 0 });
    expect(snap().audioFollow).toBe(true);
    expect(snap().audioTile).toBe(featured);
    await b.command({ type: 'set_director', on: false });
    await b.command({ type: 'set_audio_tile', tile: 0 });
    expect(snap().audioFollow).toBe(false);
    expect(tile(snap(), 0).audible).toBe(true);
    await b.command({ type: 'clear_audio' });
    expect(snap().audioTile).toBeNull();
    expect(snap().tiles.some((t) => t.audible)).toBe(false);
    stop();
  });

  it('R5: a final stays muted unless kept, and It’s back cannot hold it live', async () => {
    const { b, snap, stop } = await open('t2=final&audio=2');
    expect(tile(snap(), 1).brk.state).toBe('final');
    expect(tile(snap(), 1).audible).toBe(false);
    const r = await b.command({ type: 'its_back', tile: 1 });
    expect(r.ok).toBe(false);
    expect(tile(snap(), 1).brk.state).toBe('final');
    expect(tile(snap(), 1).audible).toBe(false);
    stop();
  });

  it('R11: keep watching a final you were hearing plays with sound', async () => {
    const { b, snap, stop } = await open('t2=final&audio=2');
    expect(tile(snap(), 1).hadAudio).toBe(true);
    await b.command({ type: 'keep_stream', tile: 1 });
    const t = tile(snap(), 1);
    expect(t.kept).toBe(true);
    expect(t.brk.muted).toBe(true);
    expect(t.audible).toBe(true);
    expect(snap().tiles.filter((x) => x.audible)).toHaveLength(1);
    stop();
  });

  it('R11: keep watching a final you were not hearing keeps the picture only', async () => {
    const { b, snap, stop } = await open('t1=final');
    expect(tile(snap(), 0).hadAudio).toBe(false);
    await b.command({ type: 'keep_stream', tile: 0 });
    expect(tile(snap(), 0).kept).toBe(true);
    expect(tile(snap(), 0).audible).toBe(false);
    expect(snap().audioFollow).toBe(true);
    await b.command({ type: 'set_audio_tile', tile: 0 });
    expect(tile(snap(), 0).audible).toBe(false);
    await b.command({ type: 'set_director', on: false });
    await b.command({ type: 'set_audio_tile', tile: 0 });
    expect(tile(snap(), 0).audible).toBe(true);
    expect(snap().audioFollow).toBe(false);
    stop();
  });

  it('keep_stream only applies to finals; the preview director never features a final', async () => {
    const { b, snap, stop } = await open('t5=final');
    expect(snap().featured).not.toBe(4);
    expect(tile(snap(), 4).hadAudio).toBe(true);
    const r = await b.command({ type: 'keep_stream', tile: 0 });
    expect(r.ok).toBe(false);
    expect(tile(snap(), 0).kept).toBe(false);
    stop();
  });

  it('adds an eighth fictional tile for 8-up captures', async () => {
    const { snap, stop } = await open('tiles=8');
    expect(snap().tiles.map((t) => t.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(snap().games.some((g) => g.id === 'preview-8')).toBe(true);
    stop();
  });

  it('audibleTile matches the engine check', () => {
    const brk = (
      state: 'live' | 'break' | 'halftime' | 'intermission' | 'delay' | 'final',
      muted: boolean,
      halftime = false,
    ) => ({ index: 2, brk: { state, muted, halftime } }) as Parameters<typeof audibleTile>[0];
    expect(audibleTile(brk('live', false), 2, false)).toBe(true);
    expect(audibleTile(brk('live', false), 1, false)).toBe(false);
    expect(audibleTile(brk('break', true), 2, true)).toBe(false);
    expect(audibleTile(brk('break', true), 2, false, true)).toBe(false);
    expect(audibleTile(brk('intermission', true), 2, false, true)).toBe(false);
    expect(audibleTile(brk('halftime', true), 2, false, true)).toBe(false);
    expect(audibleTile(brk('break', true, true), 2, false, true)).toBe(false);
    expect(audibleTile(brk('delay', true), 2, false, true)).toBe(true);
    expect(audibleTile(brk('final', true), 2, false)).toBe(false);
    expect(audibleTile(brk('final', true), 2, true)).toBe(true);
    expect(audibleTile(brk('final', true), 2, false, true)).toBe(true);
    expect(audibleTile(brk('final', true), 1, true)).toBe(false);
    // `main` widens when the audio tile may stay heard. It does not hear a second tile.
    expect(audibleTile(brk('live', false), 0, false, true)).toBe(false);
    expect(audibleTile(brk('delay', true), 0, false, true)).toBe(false);
    expect(audibleTile(brk('final', true), 0, false, true)).toBe(false);
  });

  it('with the director off, a pin does not add a second audible tile and mute can silence it', async () => {
    const { b, snap, stop } = await open('');
    await b.command({ type: 'set_director', on: false });
    await b.command({ type: 'set_audio_tile', tile: 0 });
    const pinned = await b.command({ type: 'toggle_pin', tile: 2 });
    expect(pinned.ok).toBe(true);
    expect(snap().directorOn).toBe(false);
    expect(snap().pinned).toBe(2);
    expect(snap().featured).toBe(2);
    expect(snap().audioTile).toBe(0);
    expect(
      snap()
        .tiles.filter((t) => t.audible)
        .map((t) => t.index),
    ).toEqual([0]);
    await b.command({ type: 'clear_audio' });
    expect(snap().audioTile).toBeNull();
    expect(snap().tiles.some((t) => t.audible)).toBe(false);

    await b.command({ type: 'set_audio_tile', tile: 2 });
    expect(
      snap()
        .tiles.filter((t) => t.audible)
        .map((t) => t.index),
    ).toEqual([2]);
    await b.command({ type: 'clear_audio' });
    expect(snap().tiles.some((t) => t.audible)).toBe(false);
    stop();
  });

  it('a pin yields while that game is off and takes the feature back when play returns', async () => {
    const pin = (pinned: number): Overrides => ({
      directorOn: true,
      frozenFeatured: null,
      pinned,
      chosen: null,
      audioTile: null,
      forcedLive: new Set(),
      commercialsOff: new Set(),
      hidden: new Set(),
      kept: new Set(),
    });

    const live = await open('');
    const held = applyOverrides(live.snap(), pin(4));
    expect(held.pinned).toBe(4);
    expect(held.featured).toBe(4);
    expect(held.audioTile).toBe(4);
    live.stop();

    const away = await open('t5=break');
    const yielded = applyOverrides(away.snap(), pin(4));
    expect(yielded.pinned).toBe(4);
    expect(yielded.featured).not.toBe(4);
    expect(yielded.audioTile).toBe(yielded.featured);
    expect(tile(yielded, 4).featured).toBe(false);
    away.stop();

    const back = await open('');
    const returned = applyOverrides(back.snap(), pin(4));
    expect(returned.pinned).toBe(4);
    expect(returned.featured).toBe(4);
    expect(returned.audioTile).toBe(4);
    back.stop();
  });
});

describe('browser bridge settings', () => {
  it('loads a stored "collapse" break presentation as the default, without an error', async () => {
    localStorage.setItem(
      'endzone.preview.settings',
      JSON.stringify({ breakPresentation: 'collapse', masterVolume: 40 }),
    );
    try {
      const s = await new BrowserBridge(2000, '?freeze=1').getSettings();
      expect(s.masterVolume).toBe(40);
      expect(s.masterMuted).toBe(false);
      expect(s.scoreboardPollMs).toBe(15_000);
    } finally {
      localStorage.removeItem('endzone.preview.settings');
    }
  });

  it('drops the old baseball switches from a stored file and from a patch (ez-089)', async () => {
    const old = { baseballNoHitWatch: false, baseballPitchingChangeBreaks: true };
    localStorage.setItem('endzone.preview.settings', JSON.stringify({ ...old, masterVolume: 40 }));
    try {
      const b = new BrowserBridge(2000, '?freeze=1');
      const s = await b.getSettings();
      expect(s.masterVolume).toBe(40);
      expect(Object.keys(s).filter((k) => k.startsWith('baseball'))).toEqual([]);
      await b.saveSettings({ ...old, masterVolume: 50 });
      const saved = JSON.parse(localStorage.getItem('endzone.preview.settings') ?? '{}') as object;
      expect(saved).toMatchObject({ masterVolume: 50 });
      expect(Object.keys(saved).filter((k) => k.startsWith('baseball'))).toEqual([]);
    } finally {
      localStorage.removeItem('endzone.preview.settings');
    }
  });

  it('clamps timing values like the shell and persists them', async () => {
    localStorage.removeItem('endzone.preview.settings');
    try {
      const b = new BrowserBridge(2000, '?freeze=1');
      const s = await b.saveSettings({ breakCheckMs: 10, playsPollMs: 600_000, bigMomentHoldMs: 30_000 });
      expect([s.breakCheckMs, s.playsPollMs, s.bigMomentHoldMs]).toEqual([250, 120_000, 30_000]);
      const again = await b.getSettings();
      expect(again.bigMomentHoldMs).toBe(30_000);
      expect(again.defaultStreamDelayMs).toBe(0);
      const wm = await b.saveSettings({ watermarkConfidence: 2 });
      expect(wm.watermarkConfidence).toBe(0.95);
    } finally {
      localStorage.removeItem('endzone.preview.settings');
    }
  });
});

describe('browser', () => {
  it('old preview settings with spoilerFree still load', async () => {
    localStorage.setItem(
      'endzone.preview.settings',
      JSON.stringify({ spoilerFree: true, masterVolume: 40, breakPresentation: 'collapse' }),
    );
    try {
      const { b, snap, stop } = await open('');
      const s = await b.getSettings();
      expect(s.masterVolume).toBe(40);
      expect(Object.keys(s)).not.toContain('spoilerFree');
      expect(snap().games.some((g) => g.awayScore > 0 || g.homeScore > 0)).toBe(true);
      await b.saveSettings({});
      const saved = JSON.parse(localStorage.getItem('endzone.preview.settings') ?? '{}') as Record<
        string,
        unknown
      >;
      expect(saved.spoilerFree).toBeUndefined();
      expect(saved.masterVolume).toBe(40);
      stop();
    } finally {
      localStorage.removeItem('endzone.preview.settings');
    }
  });
});

describe('browser driver', () => {
  it('demo news', async () => {
    const b = new BrowserBridge();
    const page = await b.getNews();
    expect(page.items.length).toBeGreaterThan(0);
    const item = page.items[0];
    expect(item?.teaser).toBeTruthy();
    expect(item?.author).toBeTruthy();
    expect(item?.categories.length).toBeGreaterThan(0);
    expect(item?.teaser ?? '').not.toMatch(/<[^>]+>/);
    expect(item?.headline ?? '').not.toMatch(/<[^>]+>/);
  });

  it('demo stories name their board teams so thumbnails show them (ez-012)', async () => {
    const b = new BrowserBridge();
    const page = await b.getNews();
    const ember = page.items.find((i) => i.headline.startsWith('Ember Ridge'));
    expect(ember?.teamsConfident).toEqual(['eru']);
    const games = [
      { away: { id: 'plc', name: 'Prairie Lantern' }, home: { id: 'tam', name: 'Tamarack' } },
    ] as Parameters<typeof demoTeamsIn>[1];
    expect(demoTeamsIn('Prairie Lantern clinches bowl eligibility with rout of Tamarack', games)).toEqual([
      'plc',
      'tam',
    ]);
    expect(demoTeamsIn('Coach-speak tracker', games)).toEqual([]);
  });

  it('recorded headline cards get the college sport and confident teams', async () => {
    const { snap, stop } = await open('');
    const news = snap().news;
    expect(news.length).toBeGreaterThan(0);
    for (const card of news) {
      expect(card.sport).toBe('college_football');
      expect(card.teamsConfident).toBeDefined();
    }
    expect(news.some((c) => (c.teamsConfident ?? []).length > 0)).toBe(true);
    stop();
  });
});

describe('browser preview switches', () => {
  it('reads screen=live', () => {
    expect(previewParams('?screen=live').screen).toBe('live');
    expect(previewParams('?screen=news').screen).toBe('news');
    expect(previewParams('?screen=feeds').screen).toBe('feeds');
    expect(previewParams('?screen=other').screen).toBeNull();
    expect(previewParams('').screen).toBeNull();
    expect(previewParams('?fill=1').fill).toBe(1);
    expect(previewParams('?fill=2').fill).toBe(2);
    expect(previewParams('?fill=9').fill).toBe(0);
    expect(previewParams('').fill).toBe(0);
    expect(previewParams('?final=countdown').finalCountdown).toBe(true);
    expect(previewParams('?final=countdown').states.get(0)).toBe('final');
    expect(previewParams('?nogames=1').nogames).toBe(true);
    expect(previewParams('?slate=multi').slate).toBe(true);
    expect(previewParams('?slate=multi').week).toBe(false);
    expect(previewParams('?slate=week')).toMatchObject({ slate: true, week: true });
    expect(previewParams('?channels=demo').channels).toBe(true);
  });

  it('champs=demo has a title game in each sport, and tags the featured one (ez-053)', async () => {
    const plain = await open('');
    expect(plain.snap().games.some((g) => g.champLabel)).toBe(false);
    plain.stop();
    const { snap, stop } = await open('champs=demo&mma=title');
    const tagged = snap().games.filter((g) => g.champLabel);
    const featured = snap().tiles.find((t) => t.featured)?.gameId;
    expect(tagged.find((g) => g.id === featured)?.champLabel).toBe('NATIONAL TITLE');
    expect(new Set(tagged.map((g) => g.sport ?? 'college_football'))).toEqual(
      new Set([
        'college_football',
        'pro_football',
        'college_basketball',
        'basketball',
        'baseball',
        'hockey',
        'soccer',
        'mma',
      ]),
    );
    // What the core promises, so the phone's card has room for it.
    for (const g of tagged) expect(g.champLabel!.length, g.champLabel!).toBeLessThanOrEqual(16);
    stop();
  });

  it('playoff=demo and playoff=early have a bracket whose games are on the board (ez-090)', async () => {
    const plain = await open('');
    expect(plain.snap().brackets ?? []).toEqual([]);
    plain.stop();
    for (const [moment, sizes, teams] of [
      ['demo', [4, 4, 2, 1], 18],
      ['early', [4, 4, 2, 1], 0],
    ] as const) {
      const { snap, b, stop } = await open(`playoff=${moment}`);
      const [bracket, ...more] = snap().brackets!;
      expect(more).toEqual([]);
      expect(bracket!.rounds.map((r) => r.matchups.length)).toEqual(sizes);
      const matchups = bracket!.rounds.flatMap((r) => r.matchups);
      const ids = new Set(snap().games.map((g) => g.id));
      for (const m of matchups) if (m.gameId) expect(ids.has(m.gameId), m.id).toBe(true);
      expect(matchups.flatMap((m) => m.slots).filter((s) => s.team)).toHaveLength(teams);
      expect(await b.command({ type: 'open_bracket' })).toMatchObject({ ok: true });
      stop();
    }
  });

  it('playoffs=demo serves each league once it is opened, and its live game is on the board (ez-091)', async () => {
    const { snap, b, stop } = await open('playoffs=demo');
    expect(snap().playoffs).toEqual([]);
    for (const sport of ['basketball', 'hockey', 'basketball'] as const) {
      expect(await b.command({ type: 'open_bracket', sport })).toMatchObject({ ok: true });
    }
    const [nba, nhl, ...more] = snap().playoffs!;
    expect(more).toEqual([]);
    expect([nba!.projected ?? null, nhl!.projected]).toEqual([null, 'standings']);
    expect(nhl!.asOf).toBe(snap().now);
    const on = nba!.bracket!.rounds.flatMap((r) => r.matchups).filter((m) => m.status === 'in_progress');
    expect(on).toHaveLength(1);
    expect(snap().games.find((g) => g.id === on[0]!.gameId)?.sport).toBe('basketball');
    stop();
  });

  it('playoffs= has the states without a bracket, and the demo has no data feed (ez-091)', async () => {
    for (const state of ['loading', 'failed', 'early', 'none', 'no_feed'] as const) {
      const { snap, b, stop } = await open(state === 'no_feed' ? '' : `playoffs=${state}`);
      await b.command({ type: 'open_bracket', sport: 'baseball' });
      expect(snap().playoffs).toEqual([{ sport: 'baseball', state, offSeason: false, partial: false }]);
      stop();
    }
  });

  it('draws the league whose bracket is on the boards from there (ez-091)', async () => {
    const { snap, b, stop } = await open('playoff=demo&playoffs=demo');
    await b.command({ type: 'open_bracket', sport: 'college_football' });
    expect(snap().playoffs).toEqual([]);
    stop();
  });

  it('slate=multi appends fictional games and channels=demo serves a lineup', async () => {
    const { snap, b, stop } = await open('slate=multi&channels=demo');
    const sports = new Set(snap().games.map((g) => g.sport ?? 'college_football'));
    expect(sports.has('pro_football')).toBe(true);
    expect(sports.has('hockey')).toBe(true);
    expect(sports.has('basketball')).toBe(true);
    expect(sports.has('college_basketball')).toBe(true);
    expect(sports.has('soccer')).toBe(true);
    const settings = await b.getSettings();
    expect(settings.savedAddons).toEqual([
      { name: 'Demo lineup', url: 'https://example.invalid/demo-addon' },
    ]);
    const channels = await b.listLinearChannels();
    expect(channels.map((c) => c.name)).toContain('Harbor Network');
    expect(channels).toHaveLength(10);
    expect(await b.watchChannel()).toBe(4);
    stop();
  });

  it('slate=week adds fictional games on other days, and one with no start time (ez-070)', async () => {
    const { snap, stop } = await open('slate=week');
    expect(hasManyDays(snap().games, snap().now)).toBe(true);
    const week = snap().games.filter((g) => g.id.startsWith('week-'));
    expect(week.filter((g) => g.startsAt == null).map((g) => g.id)).toEqual(['week-tbd']);
    stop();
  });

  it('a demo channel takes a free tile, keeps it, and gives it back (ez-030)', async () => {
    const { snap, b, stop } = await open('slate=multi&channels=demo');
    const before = snap().tiles.map((t) => t.index);
    const at = await b.watchChannel('https://example.invalid/harbor.m3u8', 'harbor-2');
    expect(before).not.toContain(at);
    const added = tile(snap(), at);
    expect(added).toMatchObject({ gameId: null, linear: true, source: { detail: 'Harbor 2' } });
    // Asked for again: the same tile, not a second one.
    expect(await b.watchChannel('https://example.invalid/harbor.m3u8', 'harbor-2')).toBe(at);
    await b.removeSource(added.source!.id!);
    expect(snap().tiles.map((t) => t.index)).toEqual(before);
    stop();
  });

  it('says so when every tile is taken, in the shell’s words', async () => {
    const { snap, b, stop } = await open('channels=demo');
    const ids = (await b.listLinearChannels()).map((c) => c.id);
    const free = 8 - snap().tiles.length;
    for (const id of ids.slice(0, free)) await b.watchChannel('', id);
    expect(snap().tiles).toHaveLength(8);
    await expect(b.watchChannel('', ids[free])).rejects.toThrow('All 8 tiles are in use');
    stop();
  });

  it('logos=demo draws a mark for three channels; the rest keep their monogram', async () => {
    const marks = async (query: string) => {
      const { b, stop } = await open(query);
      const list = await b.listLinearChannels();
      stop();
      return list.filter((c) => c.logo?.startsWith('data:image/svg+xml')).map((c) => c.id);
    };
    expect(await marks('channels=demo')).toEqual([]);
    expect((await marks('channels=demo&logos=demo')).sort()).toEqual(['harbor-2', 'pine', 'westbend']);
  });

  it('favs=demo stars two demo teams and feeds=failing breaks one feed', async () => {
    expect(previewParams('?favs=demo').favs).toBe(true);
    expect(previewParams('?feeds=failing').feedFailing).toBe(true);
    expect(previewParams('').favs || previewParams('').feedFailing).toBe(false);
    const { snap, b, stop } = await open('favs=demo&feeds=failing');
    const teams = (await b.getSettings()).favoriteTeams;
    expect(teams).toHaveLength(2);
    expect(teams.map((t) => t.id)).toEqual(
      snap()
        .games.slice(0, 2)
        .map((g) => g.home.id),
    );
    const feeds = await b.getFeeds();
    const on = (await b.getSettings()).newsFeeds.filter((f) => f.enabled);
    expect(feeds.filter((f) => f.state === 'failing').map((f) => f.id)).toEqual([on[1]?.id]);
    expect((await b.getNews()).failing).toBe(1);
    stop();
  });

  it('mma=<moment> adds a UFC card in that moment and a later PFL card (ez-038)', async () => {
    expect(previewParams('?mma=round').mma).toBe('round');
    expect(previewParams('?mma=other').mma).toBeNull();
    expect(previewParams('').mma).toBeNull();
    const { snap, b, stop } = await open('mma=round');
    const [ufc, pfl] = snap().games.slice(-2);
    expect(ufc).toMatchObject({ sport: 'mma', league: 'UFC', status: 'in_progress', clockLabel: 'R2 3:14' });
    expect(pfl).toMatchObject({ sport: 'mma', league: 'PFL', status: 'scheduled' });
    // A live card plays on the last tile and takes that tile's place on the Director's list.
    expect(tile(snap(), 6)).toMatchObject({ gameId: 'demo-ufc', brk: { state: 'live' } });
    const row = snap().scores.find((r) => r.tile === 6);
    expect(row).toMatchObject({ gameId: 'demo-ufc', reason: 'fight_on', excluded: false });
    // The bouts are on the game already, so there is nothing more to ask for.
    expect(await b.gameDetail('demo-ufc')).toBeNull();
    stop();
  });

  it('mma=gap is between two bouts, and a card that has not started is on no tile', async () => {
    const gap = await open('mma=gap');
    expect(tile(gap.snap(), 6)).toMatchObject({
      gameId: 'demo-ufc',
      brk: { state: 'intermission', cause: 'between_bouts', countdown: 'Back at the next bout' },
    });
    // The Director lists it last, and as out.
    expect(gap.snap().scores.at(-1)).toMatchObject({ gameId: 'demo-ufc', excluded: true });
    gap.stop();
    const soon = await open('mma=soon');
    expect(soon.snap().games.at(-2)).toMatchObject({ id: 'demo-ufc', status: 'scheduled' });
    expect(soon.snap().tiles.some((t) => t.gameId === 'demo-ufc')).toBe(false);
    soon.stop();
  });

  it('provider=N makes tile N a provider-window source (placeholder URL)', async () => {
    const { snap, stop } = await open('provider=3');
    expect(tile(snap(), 2).source?.kind).toEqual({
      kind: 'provider_window',
      external_url: 'https://provider.example.com/watch',
    });
    expect(tile(snap(), 1).source?.kind.kind).toBe('demo');
    stop();
  });
});

describe('the preview’s moments (ez-056)', () => {
  it('are of games on its board that have started, in the order they happened', async () => {
    const { snap, stop } = await open('slate=multi');
    const { moments = [], games } = snap();
    expect(moments.length).toBeGreaterThan(5);
    for (const m of moments) {
      const g = games.find((x) => x.id === m.gameId);
      expect(g, m.label).toBeDefined();
      expect(g!.status).not.toBe('scheduled');
      if (g!.sport !== 'mma') expect(m.matchup).toBe(`${g!.away.abbr}–${g!.home.abbr}`);
    }
    const times = moments.map((m) => m.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(moments.map((m) => m.id)).size).toBe(moments.length);
    stop();
  });
});

describe('the preview’s day summary (ez-065)', () => {
  it('is there once every game is over, and says what the board says', async () => {
    const { snap, stop } = await open('slate=multi&wrap=1&favs=demo');
    const { daySummary, games, tiles, moments = [] } = snap();
    expect(tiles).toEqual([]);
    expect(games.every((g) => g.status === 'final')).toBe(true);
    expect(daySummary!.finals).toBe(games.length);
    const rows = [...daySummary!.swings, ...daySummary!.upsets, ...daySummary!.favorites];
    expect(rows.length).toBeGreaterThan(5);
    for (const { gameId, sides } of rows) {
      const g = games.find((x) => x.id === gameId)!;
      const board = [
        [g.away.name, g.awayScore],
        [g.home.name, g.homeScore],
      ].sort((a, b) => Number(b[1]) - Number(a[1]));
      expect(sides.map((s) => [s.name, s.score])).toEqual(board);
    }
    // The last score of each game in the list is one the final can have.
    for (const m of moments) {
      const g = games.find((x) => x.id === m.gameId)!;
      if (m.score) expect(m.score[0] <= g.awayScore && m.score[1] <= g.homeScore, m.label).toBe(true);
    }
    stop();
    const plain = await open('slate=multi');
    expect(plain.snap().daySummary).toBeUndefined();
    plain.stop();
  });
});
