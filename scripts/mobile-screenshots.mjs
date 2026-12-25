#!/usr/bin/env node
// Capture the phone UI (src/mobile) at 412x915 CSS px, the Galaxy S26 Ultra portrait viewport, and
// audit the phone layout rules.
//
//   npm run build && npm run screenshots:mobile -- --out /tmp/endzone-mobile-shots
//
// Same approach as scripts/screenshots.mjs: serves dist/, drives headless Chrome over the DevTools
// protocol with Node's built-in WebSocket (Node >= 22), no extra dependencies. The browser preview
// plays the demo timeline (`?frame=N&freeze=1` pins a frame) and `?mobile=1` forces the phone UI;
// the phone preview switches (`tab=`, `player=1`, `pip=1`, `sheet=`, `page=`, `layout=`, `promo=1`,
// `chrome=hidden`) pick the screen; `favs=demo`, `feeds=failing`, `channels=demo` and `slate=multi`
// seed the preview's data. `insets=s26` draws the 34 dp status bar and 24 dp gesture bar.
// Placeholder data only. Device scale factor 2 (PNG is 824x1830).
//
// The audit fails the run when, on any shot:
//   - the toast lane overlaps the dock, the nav, the stage, or a final card
//   - a final card overlaps the dock or the nav
//   - the stage (tiles) runs under a visible dock, nav or side rail
//   - the bar at the end of a page ("on screen", or the picked games) runs under the nav
//   - the page scrolls sideways, or text is clipped without an ellipsis or a line clamp
//   - the overflow-hidden app shell itself scrolled (scrollIntoView does that; the nav moves)

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { resolveStatic } from './static-path.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const OUT = resolve(opt('--out', join(tmpdir(), 'endzone-mobile-shots')));
const DIST = resolve(opt('--dist', 'dist'));
const ONLY = opt('--only', null);
// Debugging: an expression evaluated in the page after load; its JSON result is printed.
const EVAL = opt('--eval', null);
const SCALE = Number(opt('--scale', '2'));
const W = 412;
const H = 915;

// Frame 47: scores on every tile, one tile in a commercial and one at halftime (see screenshots.mjs).
const BASE = '?mobile=1&insets=s26&frame=47&freeze=1&logos=demo';
/**
 * Setup: centre the first `sel` whose text includes `text` in its own scrolling box. Not
 * scrollIntoView: that also scrolls the overflow-hidden app shell and moves the nav.
 */
const scrollTo = (sel, text) => `(async () => {
  const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) =>
    e.textContent.includes(${JSON.stringify(text)}),
  );
  let box = el?.parentElement;
  while (box && !['auto', 'scroll'].includes(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (!el || !box) return false;
  const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
  box.scrollTop = Math.max(0, top - (box.clientHeight - el.offsetHeight) / 2);
  await new Promise((r) => setTimeout(r, 400));
  return true;
})()`;

/** Setup: scroll the Live page so section `id` sits `gap` px below the top (room for the bars there). */
const scrollPage = (id, gap) => `(async () => {
  const page = document.querySelector('.m-page');
  const sec = document.getElementById(${JSON.stringify(id)});
  if (!page || !sec) return false;
  page.scrollTop = sec.offsetTop - ${gap};
  await new Promise((r) => setTimeout(r, 400));
  return true;
})()`;

/** Setup: click the `sel` button labelled `text`, then wait for `done` to appear. */
const clickText = (sel, text, done) => `(async () => {
  const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)});
  el?.click();
  await new Promise((r) => setTimeout(r, 600));
  return Boolean(el && document.querySelector(${JSON.stringify(done)}));
})()`;

/** Setup: open All games from Live (ez-033: it is a view of its own), scrolled down by `y` px. */
const allGames = (y) => `(async () => {
  const link = [...document.querySelectorAll('.m-shead-a')].find((e) => e.textContent.startsWith('All games'));
  link?.click();
  await new Promise((r) => setTimeout(r, 500));
  const page = document.querySelector('.m-page');
  if (!page || !document.getElementById('m-sec-games')) return false;
  page.scrollTop = ${y};
  await new Promise((r) => setTimeout(r, 400));
  return true;
})()`;

const SHOTS = [
  { name: 'home', q: '&tab=home' },
  { name: 'home-scrolled-games', q: '&tab=home&slate=multi', setup: allGames(420) },
  { name: 'all-games', q: '&tab=home&slate=multi', setup: allGames(0) },
  {
    name: 'live-filters',
    q: '&tab=home&slate=multi',
    setup: clickText('.m-chiprail button', 'Filters', '.m-sheet .m-fset'),
  },
  {
    name: 'game-menu',
    q: '&tab=home&slate=multi',
    setup: clickText('.m-tv .m-more', '', '.m-sheet .m-moremenu'),
  },
  { name: 'multiview-1plus3', q: '&tab=multiview&layout=1p3' },
  { name: 'multiview-2x2', q: '&tab=multiview&layout=grid' },
  { name: 'controls-revealed', q: '&tab=multiview&layout=1p3', scrollStage: true },
  { name: 'controls-hidden', q: '&tab=multiview&layout=1p3&chrome=hidden' },
  { name: 'controls-sheet', q: '&tab=multiview&layout=1p3&sheet=controls' },
  { name: 'slab-menu', q: '&tab=multiview&layout=1p3&sheet=slab' },
  { name: 'swap-sheet', q: '&tab=multiview&layout=1p3&sheet=swap' },
  { name: 'picture-sheet', q: '&tab=multiview&layout=1p3&sheet=picture' },
  {
    name: 'controls-sheet-captions',
    q: '&tab=multiview&layout=1p3&sheet=controls',
    setup: scrollTo('.m-switch', 'Captions'),
  },
  { name: 'player', q: '&player=1' },
  { name: 'break', q: '&player=1&main=2&t2=break' },
  { name: 'final-card', q: '&tab=multiview&layout=1p3&main=2&t2=final' },
  { name: 'promotion-toast', q: '&tab=multiview&layout=1p3&tiles=8&promo=1', scrollStage: true },
  { name: 'settings', q: '&settings=1' },
  { name: 'settings-director', q: '&settings=1&page=director' },
  { name: 'settings-phone', q: '&settings=1&page=phone' },
  { name: 'pip-layout', q: '&pip=1', size: [384, 216] },
  {
    name: 'live-filters-channels',
    q: '&tab=home&slate=multi&channels=demo',
    setup: scrollPage('m-sec-channels', 130),
  },
  {
    name: 'live-multiselect',
    q: '&tab=home&slate=multi',
    // Select for Multiview is in a game's … menu, for a game that is not on screen yet.
    setup: `(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (!(await ${allGames(0)})) return false;
      document.querySelector('.m-gsec .m-linkb[aria-expanded="false"]')?.click();
      await wait(300);
      let picked = 0;
      for (const more of document.querySelectorAll('.m-tv .m-more')) {
        if (picked === 2) break;
        more.click();
        await wait(300);
        const item = document.querySelector('.m-moremenu [data-item="select"]:not(:disabled)');
        if (item) picked += 1;
        (item ?? document.querySelector('.m-sheet .m-sheet-head .m-ib'))?.click();
        await wait(300);
      }
      return picked === 2 && Boolean(document.querySelector('.m-mvbar.pick'));
    })()`,
  },
  { name: 'live-your-teams', q: '&tab=home&favs=demo', setup: scrollPage('m-sec-teams', 130) },
  { name: 'news', q: '&tab=news' },
  { name: 'news-team-filter', q: '&tab=news&favs=demo&feeds=failing' },
  {
    name: 'news-feed-status',
    q: '&tab=news&feeds=failing',
    setup: clickText('.m-news-bar button', 'Feed status', '.m-sheet .m-feedstat'),
  },
  { name: 'feeds', q: '&tab=feeds' },
  { name: 'feeds-failing-check-all', q: '&tab=feeds&feeds=failing' },
  {
    name: 'feeds-where-stories-show',
    q: '&tab=feeds',
    setup: scrollTo('.m-feedwhere h2', 'Where stories show'),
  },
  { name: 'settings-news-clips', q: '&settings=1&page=news' },
  {
    name: 'settings-phone-pictures',
    q: '&settings=1&page=phone',
    setup: scrollTo('.m-switch', 'Pictures on mobile data'),
  },
  { name: 'multiview-2x2-fillers', q: '&tab=multiview&layout=grid&fill=2' },
  { name: 'multiview-1plus3-fillers', q: '&tab=multiview&layout=1p3&fill=1' },
  { name: 'no-games', q: '&tab=multiview&nogames=1' },
  { name: 'landscape-home', q: '&tab=home', size: [915, 412] },
  { name: 'landscape-news', q: '&tab=news', size: [915, 412] },
  { name: 'landscape-multiview', q: '&tab=multiview&layout=grid&fill=2&chrome=hidden', size: [915, 412] },
  { name: 'landscape-multiview-controls', q: '&tab=multiview&layout=1p3&slate=multi', size: [915, 412] },
  { name: 'landscape-settings', q: '&tab=home&settings=1', size: [915, 412] },
  {
    name: 'landscape-final',
    q: '&tab=multiview&layout=grid&final=countdown&chrome=hidden',
    size: [915, 412],
  },
  { name: 'landscape-no-games', q: '&tab=multiview&nogames=1&chrome=hidden', size: [915, 412] },
  {
    name: 'landscape-stats',
    q: '&tab=home',
    size: [915, 412],
    setup: `(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      document.querySelector('.m-hero .bb-match')?.click();
      await wait(700);
      return Boolean(document.querySelector('[aria-label="The game in numbers"]'));
    })()`,
  },
];

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (existsSync(p)) return p;
  }
  throw new Error('Chrome not found; set CHROME=/path/to/chrome');
}

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function serve(root) {
  const server = createServer((req, res) => {
    const urlPath = new URL(req.url, 'http://x').pathname;
    let file = resolveStatic(root, urlPath);
    if (file == null) {
      res.writeHead(400);
      res.end('bad path');
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'endzone-mshots-'));
  const proc = spawn(
    findChrome(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      '--font-render-hinting=none',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  return new Promise((ok, fail) => {
    let buf = '';
    const t = setTimeout(() => fail(new Error('Chrome did not start')), 20000);
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(t);
        ok({ proc, ws: m[1], profile });
      }
    });
    proc.on('exit', () => fail(new Error(`Chrome exited:\n${buf}`)));
  });
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.waiters = [];
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { ok, fail } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) fail(new Error(JSON.stringify(msg.error)));
        else ok(msg.result);
      } else if (msg.method) {
        this.waiters = this.waiters.filter((w) => !(w.method === msg.method && (w.ok(msg.params), true)));
      }
    };
  }
  open() {
    return new Promise((ok, fail) => {
      this.ws.onopen = ok;
      this.ws.onerror = fail;
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((ok, fail) => this.pending.set(id, { ok, fail }));
  }
  once(method) {
    return new Promise((ok) => this.waiters.push({ method, ok }));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Runs in the page: the phone layout rules. */
function auditInPage() {
  const vis = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return null;
    if (el.closest('[data-hidden="1"]')) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };
  const hit = (a, b) =>
    a &&
    b &&
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const q = (s) => vis(document.querySelector(s));
  const toast = q('.m-toast');
  const dock = q('.m-dock');
  const nav = q('.m-nav');
  const rail = q('.m-railnav');
  const docked = q('.m-pagedock');
  // Sideways with its controls up, the stage also has the bench and the dock's own room: the games count.
  const stage =
    q('.m-app[data-framed]:not([data-covered]) .m-wall') ?? q('.m-app:not([data-covered]) .m-stage');
  const finals = [...document.querySelectorAll('.m-final')].map(vis).filter(Boolean);
  const problems = [];
  if (hit(toast, dock)) problems.push('toast overlaps the dock');
  if (hit(toast, nav)) problems.push('toast overlaps the nav');
  if (hit(toast, stage)) problems.push('toast overlaps the stage');
  for (const f of finals) {
    if (hit(f, toast)) problems.push('final card overlaps the toast');
    if (hit(f, dock)) problems.push('final card overlaps the dock');
    if (hit(f, nav)) problems.push('final card overlaps the nav');
  }
  if (hit(stage, dock)) problems.push('stage runs under the dock');
  if (hit(stage, nav)) problems.push('stage runs under the nav');
  if (hit(stage, rail)) problems.push('stage runs under the side rail');
  if (hit(docked, nav)) problems.push('the docked bar runs under the nav');
  if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('page scrolls sideways');
  const shell = document.querySelector('.m-app');
  if (shell && (shell.scrollTop > 0 || shell.scrollLeft > 0))
    problems.push('the app shell scrolled (the nav moved)');
  const clipped = [];
  for (const el of document.querySelectorAll('.m-app *')) {
    const cs = getComputedStyle(el);
    if (
      cs.display === 'none' ||
      !el.textContent.trim() ||
      el.closest('.m-chiprail, .m-chips, .m-row, .m-hsc, .set-menu')
    )
      continue;
    if (el.closest('.m-tile.r-hidden, .sr-only, .lg')) continue;
    // Visually hidden on purpose (screen-reader text): 1px box clipped to nothing.
    if (cs.clipPath === 'inset(50%)' && el.clientWidth <= 1) continue;
    const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (!own) continue;
    const clips = ['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
    if (clips && cs.textOverflow !== 'ellipsis' && cs.webkitLineClamp === 'none') {
      clipped.push(el.textContent.trim().slice(0, 40));
    }
  }
  if (clipped.length) problems.push(`clipped text: ${clipped.slice(0, 5).join(' | ')}`);
  const box = (r) =>
    r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null;
  return {
    problems,
    boxes: { toast: box(toast), dock: box(dock), nav: box(nav), stage: box(stage), finals: finals.map(box) },
  };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('Run `npm run build` first');
  const server = await serve(DIST);
  const base = `http://127.0.0.1:${server.address().port}/`;
  const chrome = await launchChrome();
  const cdp = new Cdp(chrome.ws);
  const report = {};
  let failed = false;
  try {
    await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => cdp.send(m, p, sessionId);
    await s('Page.enable');
    await s('Runtime.enable');
    await s('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await s('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    for (const shot of SHOTS) {
      if (ONLY && !ONLY.split(',').includes(shot.name)) continue;
      const [w, h] = shot.size ?? [W, H];
      await s('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: SCALE,
        mobile: true,
        screenOrientation:
          w > h ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 },
      });
      const loaded = cdp.once('Page.loadEventFired');
      await s('Page.navigate', { url: base + BASE + shot.q });
      await loaded;
      await sleep(2500); // lazy timeline chunk + canvas frames
      if (shot.setup) {
        const { result: ran } = await s('Runtime.evaluate', {
          expression: shot.setup,
          awaitPromise: true,
          returnByValue: true,
        });
        if (ran.value !== true) throw new Error(`${shot.name}: setup did not find its target`);
      }
      if (shot.scrollStage) {
        await s('Runtime.evaluate', {
          expression: `(() => { const st = document.querySelector('.m-stage'); if (st) st.scrollTop = st.scrollHeight; })()`,
        });
        await sleep(400);
      }
      if (EVAL) {
        const { result: ev } = await s('Runtime.evaluate', {
          expression: EVAL,
          returnByValue: true,
          awaitPromise: true,
        });
        console.log(`${shot.name} eval:`, JSON.stringify(ev.value));
      }
      const { result } = await s('Runtime.evaluate', {
        expression: `(${auditInPage.toString()})()`,
        returnByValue: true,
      });
      const a = result.value;
      report[shot.name] = a;
      const { data } = await s('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(OUT, `${shot.name}.png`), Buffer.from(data, 'base64'));
      console.log(`${shot.name}.png  ${a.problems.length ? a.problems.join('; ') : 'ok'}`);
      if (a.problems.length) failed = true;
    }
  } finally {
    chrome.proc.kill('SIGTERM');
    server.close();
    await sleep(300);
    rmSync(chrome.profile, { recursive: true, force: true });
  }
  writeFileSync(join(OUT, 'mobile-layout-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`wrote ${OUT} (scale ${SCALE})`);
  if (failed) {
    console.error('phone layout audit failed: see mobile-layout-report.json');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
