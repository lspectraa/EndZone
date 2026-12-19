#!/usr/bin/env node
// Capture the Control Room UI at 1440x900 and 1280x800 and audit the layout.
//
//   npm run build && npm run screenshots            # writes docs/screenshots/
//   node scripts/screenshots.mjs --mockup FILE.html --out /tmp/mockup   # same capture of a mockup
//   npm run screenshots -- --compare /tmp/mockup/layout-report.json      # + comparison.md
//   node scripts/screenshots.mjs --set sources --out /tmp/sources        # Settings › Sources set (1280 wide)
//
// No extra dependencies: serves dist/ with a tiny static server, drives headless Chrome over the
// DevTools protocol with Node's built-in WebSocket (Node >= 22), and needs Chrome/Chromium
// (set CHROME=/path/to/chrome if it isn't on PATH). The browser preview plays the demo
// timeline; `?frame=N&freeze=1` pins a frame so captures are deterministic. Placeholder data only.
//
// The audit (written to <out>/layout-report.json) lists, per viewport:
//   - regions: the bounding box of each major region (for comparing with the mockup)
//   - overflow: elements whose text is clipped without an ellipsis, line clamp or fade mask
//     (the score crawl and the clip row scroll by design and are skipped)
//   - overlaps: pairs of sibling regions that overlap
//   - offscreen: regions that extend past the viewport
// and the script exits non-zero if overflow, overlaps or offscreen are non-empty.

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
const OUT = resolve(opt('--out', 'docs/screenshots'));
const MOCKUP = opt('--mockup', null);
const DIST = resolve(opt('--dist', 'dist'));
const COMPARE = opt('--compare', null);
const ONLY = opt('--only', null);
// `--set sources`: the Settings › Sources captures (ADR-014) at 1280x900, named 01-list.png etc.
const SET = opt('--set', null);
if (SET != null && SET !== 'sources') throw new Error(`unknown --set ${SET}`);
const SIZES =
  SET === 'sources'
    ? [[1280, 900]]
    : [
        [1440, 900],
        [1280, 800],
      ];
// Frame 47 of src/demo/timeline.json: the director rail's order, one tile in a commercial
// break and one at halftime; `t3=likely` adds the likely-break chip (the 01 mockup's layout).
// Frame 16 is the big-moment cut: the director switched early to a touchdown that is still on its
// way to the stream. The Timing shot opens Settings → 09 Timing over the same frame.
// `sizes` limits a shot to some viewports; `setup` runs in the page (awaited) before the capture.
const OPEN_TIMING = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  document.querySelector('button[aria-label="Settings"]')?.click();
  await wait(900);
  const tab = [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.includes('Timing'));
  tab?.click();
  tab?.focus();
  await wait(600);
  return Boolean(tab);
})()`;
// Settings → 04 Director, scrolled to the watermark confidence meter (ADR-011).
const OPEN_DIRECTOR = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  document.querySelector('button[aria-label="Settings"]')?.click();
  await wait(900);
  const tab = [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.includes('Director'));
  tab?.click();
  tab?.focus();
  await wait(600);
  const meter = document.querySelector('[role="slider"][aria-label="Watermark confidence"]');
  meter?.scrollIntoView({ block: 'center' });
  await wait(300);
  return Boolean(tab && meter);
})()`;
// First-run setup: wait for it to open, then press Next until step `n`.
const SETUP_STEP = (n) => `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 20 && !document.querySelector('.su-screen'); i++) await wait(100);
  for (let i = 1; i < ${n}; i++) {
    [...document.querySelectorAll('.su-foot button')].at(-1)?.click();
    await wait(250);
  }
  return Boolean(document.querySelector('.su-screen'));
})()`;
// Settings › Sources (ADR-014). `sources=demo` seeds placeholder entries (one failing, one
// paused); without it the list is empty. Each setup opens Settings from the top-bar Sources
// button (the shortcut under test) and then drives the section like a user would.
const SRC = (body) => `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const name = (b) => (b.getAttribute('aria-label') || b.textContent).replace(/\\s+/g, ' ').trim();
  const btn = (re, root = document) => [...root.querySelectorAll('button')].find((b) => re.test(name(b)));
  const type = (el, text) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  btn(/^Sources/)?.click();
  await wait(1200);
  if (!document.querySelector('.src-add')) return false;
  ${body}
})()`;
const M3U = [
  '#EXTM3U',
  '#EXTINF:-1 group-title="Sports",Example Sports 1',
  'https://cdn.example.com/s1.m3u8',
  '#EXTINF:-1 group-title="Sports",Example Sports 2',
  'https://cdn.example.com/s2.m3u8',
  '#EXTINF:-1 group-title="Sports",Example Sports Extra',
  'https://cdn.example.com/s3.m3u8',
  '#EXTINF:-1 group-title="News",Example News 24',
  'https://cdn.example.com/n1.m3u8',
  '#EXTINF:-1 group-title="Movies",Example Movies',
  'https://cdn.example.com/m1.m3u8',
  '#EXTINF:-1 group-title="Movies",Example Classics',
  'not a link',
].join('\\n');
const FEED = (body) => `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const type = (el, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const input = document.querySelector('[aria-label="Feed address"]');
  if (!input) return false;
  ${body}
})()`;
// Adds the demo feed through the Add feed form (used before the duplicate and edit shots).
const ADD_DEMO_FEED = `type(input, 'https://news.example.org/feed.xml');
  await wait(50);
  input.closest('form')?.querySelector('button[type="submit"]')?.click();
  await wait(500);
  [...document.querySelectorAll('.add-ok button')].find((b) => b.textContent === 'Add feed')?.click();
  await wait(300);`;
const SOURCE_SHOTS = [
  { name: '01-list', query: '?frame=16&freeze=1&sources=demo', setup: SRC('return Boolean(document.querySelector(".src-banner"));') },
  {
    name: '02-paste-preview',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`type(document.getElementById('src-paste'), '${M3U}');
      await wait(150);
      btn(/^Add$/)?.click();
      await wait(800);
      const p = document.querySelector('.src-preview');
      document.querySelector('.src-add')?.scrollIntoView({ block: 'start' });
      document.querySelector('.set-stage')?.scrollBy(0, -16);
      await wait(300);
      return Boolean(p);`),
  },
  {
    name: '03-playlist-manage',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`btn(/^Manage Home lineup$/)?.click();
      await wait(800);
      btn(/^Test Example Sports 1$/)?.click();
      await wait(600);
      return Boolean(document.querySelector('.src-crumbs'));`),
  },
  {
    name: '04-find-streams',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`btn(/^Use Example Events add-on$/)?.click();
      await wait(400);
      btn(/^Find streams$/)?.click();
      await wait(600);
      const q = document.getElementById('src-find');
      if (!q) return false;
      type(q, 'coldwater');
      await wait(150);
      q.form.requestSubmit();
      await wait(800);
      btn(/^Test Example Sports 1$/)?.click();
      await wait(800);
      return Boolean(document.querySelector('.src-results'));`),
  },
  {
    name: '05-undo-toast',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`btn(/^Remove Saturday feed$/)?.click();
      await wait(1200);
      return Boolean(btn(/^Undo$/));`),
  },
  { name: '06-empty', query: '?frame=16&freeze=1', setup: SRC('return Boolean(document.querySelector(".src-cards"));') },
  {
    name: '07-stream-test',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`btn(/^Manage Saturday feed$/)?.click();
      await wait(800);
      btn(/^Test$/)?.click();
      await wait(900);
      return Boolean(document.getElementById('src-sl-addr'));`),
  },
  {
    name: '08-error',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`type(document.getElementById('src-paste'), 'hello there');
      await wait(150);
      btn(/^Add$/)?.click();
      await wait(800);
      const a = document.querySelector('.src-add [role="alert"]');
      a?.scrollIntoView({ block: 'center' });
      await wait(300);
      return Boolean(a);`),
  },
  {
    name: '09-addon-manage',
    query: '?frame=16&freeze=1&sources=demo',
    setup: SRC(`btn(/^Manage Example Events add-on$/)?.click();
      await wait(1000);
      return Boolean(document.querySelector('.src-crumbs'));`),
  },
  {
    name: '10-loading',
    query: '?frame=16&freeze=1&sources=demo&checks=slow',
    setup: SRC(`btn(/^Check all$/)?.click();
      await wait(700);
      return Boolean(document.querySelector('.src-loading'));`),
  },
];
const SHOTS = MOCKUP
  ? [{ name: 'mockup', query: '?capture=1' }]
  : SET === 'sources'
  ? SOURCE_SHOTS
  : [
      { name: 'control-room', query: '?frame=47&freeze=1&t3=likely' },
      { name: 'big-moment-cut', query: '?frame=16&freeze=1', sizes: ['1280x800'] },
      { name: 'settings-timing', query: '?frame=16&freeze=1&screen=live', sizes: ['1280x800'], setup: OPEN_TIMING },
      { name: 'settings-watermark', query: '?frame=16&freeze=1&screen=live', sizes: ['1280x800'], setup: OPEN_DIRECTOR },
      {
        name: 'news',
        query: '?frame=47&freeze=1&screen=news',
        sizes: ['1440x900'],
        regions: { news: 'main.news-page header', filters: '.nf' },
      },
      {
        name: 'feeds',
        query: '?frame=47&freeze=1&screen=feeds',
        sizes: ['1440x900'],
        regions: { feeds: 'main.feeds-page header' },
      },
      {
        name: 'feeds-add-preview',
        query: '?frame=47&freeze=1&screen=feeds',
        sizes: ['1440x900'],
        regions: { preview: '.add-ok' },
        setup: FEED(`type(input, 'https://news.example.org/feed.xml');
          await wait(50);
          input.closest('form')?.querySelector('button[type="submit"]')?.click();
          await wait(500);
          document.querySelector('.add-ok')?.scrollIntoView({ block: 'center' });
          await wait(200);
          return Boolean(document.querySelector('.add-ok'));`),
      },
      {
        name: 'feeds-bad-link',
        query: '?frame=47&freeze=1&screen=feeds',
        sizes: ['1440x900'],
        regions: { rejected: '.add-bad' },
        setup: FEED(`type(input, 'https://news.example.org/page');
          await wait(50);
          input.closest('form')?.querySelector('button[type="submit"]')?.click();
          await wait(500);
          document.querySelector('.add-bad')?.scrollIntoView({ block: 'center' });
          await wait(200);
          return Boolean(document.querySelector('.add-bad'));`),
      },
      {
        name: 'feeds-duplicate',
        query: '?frame=47&freeze=1&screen=feeds',
        sizes: ['1440x900'],
        regions: { duplicate: '.add-dup' },
        setup: FEED(`${ADD_DEMO_FEED}
          type(input, 'https://news.example.org/feed.xml');
          await wait(50);
          input.closest('form')?.querySelector('button[type="submit"]')?.click();
          await wait(300);
          document.querySelector('.add-dup')?.scrollIntoView({ block: 'center' });
          await wait(200);
          return Boolean(document.querySelector('.add-dup'));`),
      },
      {
        name: 'feeds-sport-and-team',
        query: '?frame=47&freeze=1&screen=feeds',
        sizes: ['1440x900'],
        regions: { edit: '.feed-edit' },
        setup: FEED(`${ADD_DEMO_FEED}
          const menus = document.querySelectorAll('[aria-label^="Actions for"]');
          menus[menus.length - 1]?.click();
          await wait(100);
          [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent === 'Sport and team')?.click();
          await wait(200);
          document.querySelector('.feed-edit')?.scrollIntoView({ block: 'center' });
          await wait(200);
          return Boolean(document.querySelector('.feed-edit'));`),
      },
      {
        name: 'home-story-lane',
        query: '?frame=47&freeze=1&screen=live',
        sizes: ['1440x900'],
        regions: { headlines: '.hl-lane' },
        setup: `(async () => {
          const lane = document.querySelector('.hl-lane');
          lane?.scrollIntoView({ block: 'center' });
          await new Promise((r) => setTimeout(r, 300));
          return Boolean(lane);
        })()`,
      },
      {
        name: 'multiview-fillers',
        query: '?frame=47&freeze=1&fill=2',
        sizes: ['1440x900'],
        regions: { filler: '[data-filler]' },
      },
      {
        name: 'final-countdown',
        query: '?frame=47&freeze=1&fill=2&final=countdown',
        sizes: ['1440x900'],
        regions: { final: '.ov.fin' },
      },
      // First-run setup (Blitz ez-007): `setup=1` makes the preview a first run. Each shot walks
      // Next to its step, so a step that clips or overflows at Steam Deck size fails the audit.
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
        name: `setup-step-${n}`,
        query: '?frame=47&freeze=1&screen=live&setup=1',
        sizes: n === 1 ? ['1440x900', '1280x800'] : ['1280x800'],
        regions: { setup: '.su-screen', step: '.su-main', foot: '.su-foot' },
        setup: SETUP_STEP(n),
      })),
      {
        name: 'home-by-league',
        query: '?frame=47&freeze=1&screen=live&slate=multi',
        sizes: ['1280x800'],
        regions: { chips: '.lchips', league: '.glist .lg-h' },
        setup: `(async () => {
          document.querySelector('.glist')?.scrollIntoView({ block: 'start' });
          await new Promise((r) => setTimeout(r, 300));
          return Boolean(document.querySelector('.lchips'));
        })()`,
      },
      {
        name: 'no-games-on',
        query: '?frame=47&freeze=1&nogames=1',
        sizes: ['1440x900'],
        regions: { empty: '.nogames' },
      },
      {
        name: 'game-numbers',
        query: '?frame=47&freeze=1&screen=live',
        sizes: ['1440x900'],
        regions: { numbers: '.gn' },
        setup: `(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const btn = [...document.querySelectorAll('button')].find((b) => /Show stats/.test(b.textContent || ''));
          btn?.scrollIntoView({ block: 'center' });
          btn?.click();
          await wait(600);
          document.querySelector('.gn')?.scrollIntoView({ block: 'center' });
          await wait(200);
          return Boolean(document.querySelector('.gn'));
        })()`,
      },
    ];

// Regions compared with the mockup (selectors exist in both the app and 01-control-room.html).
const REGIONS = {
  topbar: 'header.top',
  ticker: '.ticker',
  stage: '.stage',
  featured: '.tile.featured',
  caption: '.caption',
  rail: 'aside.rail',
  footer: 'footer.note',
};

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const p of [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]) {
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

function serve(root, single) {
  const server = createServer((req, res) => {
    const urlPath = new URL(req.url, 'http://x').pathname;
    let file = single ?? resolveStatic(root, urlPath);
    if (file == null) {
      res.writeHead(400);
      res.end('bad path');
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      file = single ?? join(root, 'index.html');
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function launchChrome() {
  const profile = mkdtempSync(join(tmpdir(), 'endzone-shots-'));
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
      '--force-device-scale-factor=1',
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

/** Runs in the page: region boxes, clipped text, overlaps, offscreen regions. */
function auditInPage(regionSelectors) {
  const vw = innerWidth;
  const vh = innerHeight;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const regions = {};
  for (const [name, sel] of Object.entries(regionSelectors)) {
    const el = document.querySelector(sel);
    if (el) regions[name] = box(el);
  }
  const overflow = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (el.clientWidth < 2 || el.clientHeight < 2) continue;
    // Strips that scroll or crawl by design (the score crawl, the clip row, settings).
    if (el.closest('.ticker, .cliprow, .sr-only, .hov, .dock, .strip')) continue;
    // Settings scrolls by design; first-run setup (also a .set-screen) is audited.
    if (el.closest('.set-screen:not(.su-screen)')) continue;
    if (!el.textContent.trim()) continue;
    const clipsX = ['hidden', 'clip'].includes(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
    const clipsY = ['hidden', 'clip'].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 2;
    if (!clipsX && !clipsY) continue;
    // A fade-out mask (the rolling news list) is a deliberate, clean truncation.
    const mask = cs.maskImage || cs.webkitMaskImage;
    if (mask && mask !== 'none') continue;
    // Clipping is fine when the text that overflows ends in an ellipsis or a line clamp.
    const clean = (n) => {
      const has = (node) => {
        if (!node) return false;
        const c = getComputedStyle(node);
        return c.textOverflow === 'ellipsis' || c.webkitLineClamp !== 'none';
      };
      return has(n) || has(n.parentElement);
    };
    const r = el.getBoundingClientRect();
    const cut = [el, ...el.querySelectorAll('*')].filter((n) => {
      if (!n.textContent.trim() || getComputedStyle(n).display === 'none') return false;
      const b = n.getBoundingClientRect();
      if (n.closest('.sr-only, .hov, .dock, .strip')) return false;
      const own = [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
      return own && (b.right > r.right + 1 || b.bottom > r.bottom + 2) && !clean(n) && n !== el;
    });
    const selfCut =
      clipsX && !clean(el) && [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (cut.length || selfCut) {
      overflow.push({ text: el.textContent.trim().slice(0, 60), cls: String(el.className), ...box(el) });
    }
  }
  const names = ['topbar', 'ticker', 'stage', 'rail', 'clips', 'footer'];
  const overlaps = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = regions[names[i]];
      const b = regions[names[j]];
      if (!a || !b) continue;
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ix > 1 && iy > 1) overlaps.push([names[i], names[j], ix, iy]);
    }
  }
  const offscreen = Object.entries(regions)
    .filter(([n, r]) => {
      if (n === 'ticker') return false;
      // A shot that scrolls to its subject leaves the top bar above the viewport.
      if (scrollY > 1 && r.y < -1) return false;
      return r.x < -1 || r.y < -1 || r.x + r.w > vw + 1 || r.y + r.h > vh + 1;
    })
    .map(([n]) => n);
  // Type scale: computed font sizes of key text.
  const fs = (sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).fontSize : null;
  };
  const type = {
    wordmark: fs('.brand .word, .brand .mark, .brand'),
    ticker: fs('.tk-t'),
    captionHeadline: fs('.cap-m'),
    captionContext: fs('.cap-s'),
    railHeading: fs('.rail h2'),
    leverageRow: fs('.dl-n'),
    newsHeadline: fs('.news .nh'),
    footer: fs('footer.note'),
  };
  return { viewport: [vw, vh], regions, overflow, overlaps, offscreen, type };
}

/** Markdown table: app regions and type scale vs the mockup's, per viewport. */
function comparison(app, mock) {
  let md = '# Control Room: app vs 01 mockup\n\n';
  md +=
    'Generated by `scripts/screenshots.mjs --compare`. Boxes are `x,y w×h` in CSS px; Δ is app − mockup.\n';
  for (const [w, h] of SIZES) {
    const a = app[`control-room-${w}x${h}`];
    const m = mock[`mockup-${w}x${h}`];
    if (!a || !m) continue;
    md += `\n## ${w}×${h}\n\n| Region | App | Mockup | Δ |\n|---|---|---|---|\n`;
    const f = (r) => (r ? `${r.x},${r.y} ${r.w}×${r.h}` : '—');
    for (const k of Object.keys(m.regions)) {
      const ra = a.regions[k];
      const rm = m.regions[k];
      const d = ra && rm ? ['x', 'y', 'w', 'h'].map((c) => ra[c] - rm[c]) : null;
      const ds = d ? (d.every((v) => v === 0) ? 'same' : `${d.join(', ')}`) : '—';
      md += `| ${k} | ${f(ra)} | ${f(rm)} | ${ds} |\n`;
    }
    md += '\n| Text | App | Mockup |\n|---|---|---|\n';
    for (const k of Object.keys(a.type)) md += `| ${k} | ${a.type[k]} | ${m.type[k] ?? '—'} |\n`;
    const issues = (r) =>
      `${r.overflow.length} clipped · ${r.overlaps.length} overlaps · ${r.offscreen.length} offscreen`;
    md += `\nAudit: app ${issues(a)}; mockup ${issues(m)}.\n`;
  }
  return md;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (!MOCKUP && !existsSync(join(DIST, 'index.html'))) throw new Error('Run `npm run build` first');
  const server = await serve(MOCKUP ? resolve(MOCKUP, '..') : DIST, MOCKUP ? resolve(MOCKUP) : null);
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
    // Reduced motion: no mid-transition frames in the capture.
    await s('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    for (const [w, h] of SIZES) {
      await s('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: 1,
        mobile: false,
      });
      for (const shot of SHOTS) {
        if (ONLY && !ONLY.split(',').includes(shot.name)) continue;
        if (shot.sizes && !shot.sizes.includes(`${w}x${h}`)) continue;
        const loaded = cdp.once('Page.loadEventFired');
        await s('Page.navigate', { url: base + shot.query });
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
        const regions = { ...REGIONS, ...(shot.regions ?? {}) };
        const { result } = await s('Runtime.evaluate', {
          expression: `(${auditInPage.toString()})(${JSON.stringify(regions)})`,
          returnByValue: true,
        });
        const a = result.value;
        const key = SET === 'sources' ? shot.name : `${shot.name}-${w}x${h}`;
        report[key] = a;
        const { data } = await s('Page.captureScreenshot', { format: 'png' });
        writeFileSync(join(OUT, `${key}.png`), Buffer.from(data, 'base64'));
        const bad = a.overflow.length + a.overlaps.length + a.offscreen.length;
        console.log(
          `${key}.png  overflow=${a.overflow.length} overlaps=${a.overlaps.length} offscreen=${a.offscreen.length}`,
        );
        if (bad && !MOCKUP) failed = true;
      }
    }
  } finally {
    chrome.proc.kill('SIGTERM');
    server.close();
    await sleep(300);
    rmSync(chrome.profile, { recursive: true, force: true });
  }
  writeFileSync(join(OUT, 'layout-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`wrote ${join(OUT, 'layout-report.json')}`);
  if (COMPARE) {
    writeFileSync(join(OUT, 'comparison.md'), comparison(report, JSON.parse(readFileSync(COMPARE, 'utf8'))));
    console.log(`wrote ${join(OUT, 'comparison.md')}`);
  }
  if (failed) {
    console.error('layout audit failed: see overflow/overlaps/offscreen in layout-report.json');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
