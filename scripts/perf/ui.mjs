// Page timing harness (ez-039): the built UI in headless Chrome, fed the exact events the shell sends.
//
//   EZ_PERF_OUT=/tmp/ez-perf cargo test --release -p endzone --lib perf_shell_loop -- --ignored --nocapture
//   npm run build
//   node scripts/perf/ui.mjs --dist dist --data /tmp/ez-perf --ui desktop [--json out.json] [--shots DIR]
//
// `--start-only` stops after the cold starts (`--loads N`).
//
// `--profile` also prints the functions that take the most time in the quiet seconds. Build with
// `npx vite build --minify false --outDir <dir>` first, so they have their names.
//
// `--ui mobile` runs the phone UI with the CPU slowed 4x. One Chrome, one page, nothing leaves the
// machine: logos and pictures come from this script's server, stream and embed requests are held open.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const DIST = resolve(opt('--dist', 'dist'));
const MOBILE = opt('--ui', 'desktop') === 'mobile';
/** The desktop and the phone get their own recording: the phone's has its four screens. */
const DATA = resolve(opt('--data', '/tmp/ez-perf'), MOBILE ? 'phone' : 'desktop');
const LOADS = Number(opt('--loads', '5'));
const SHOTS = opt('--shots', null);
const PROFILE = args.includes('--profile');
const CPU = MOBILE ? 4 : 1;
const SIZE = MOBILE ? { w: 412, h: 915, scale: 2 } : { w: 1440, h: 900, scale: 1 };
/** Scoreboards land every 15 recorded seconds. Each screen gets five quiet seconds, then one of those. */
const ROUND = 15;
const QUIET = 5;

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const ART = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#4a7"/><path d="M18 32h28M32 18v28" stroke="#fff" stroke-width="6"/></svg>`;
const art = (text) => text.replace(/ez(logo|img):\/\/localhost\//g, 'http://ez$1.localhost/');
const data = (name) => (existsSync(join(DATA, name)) ? art(readFileSync(join(DATA, name), 'utf8')) : null);
const events = data('events.tsv');
if (!events) throw new Error(`no events.tsv in ${DATA}`);
const served = {
  'events.tsv': events,
  // What `get_snapshot` answers when the page starts: the state just before the first event.
  'start.json': data('start.json'),
  'sources.json': data('sources.json'),
  'settings.json': data('settings.json'),
  'news.json': data('news.json'),
};
const start = JSON.parse(served['start.json']);
// Recordings from before the shell sent patches hold the bare snapshot.
const NOW = (start.snapshot ?? start).now;
const server = createServer((req, res) => {
  const host = req.headers.host ?? '';
  if (host.startsWith('ezlogo.') || host.startsWith('ezimg.')) {
    res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' });
    return res.end(ART);
  }
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.startsWith('/__perf/')) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end(served[path.slice(8)] ?? '');
  }
  let file = resolve(DIST, `.${path}`);
  if (!(file === DIST || file.startsWith(DIST + sep)) || !existsSync(file) || statSync(file).isDirectory())
    file = join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;

/** In the page, before anything else: the shell's side of Tauri, answering from the recording. */
const SHELL = `(() => {
  // The page's clock runs from the recording's first second, so the same games are on today's board.
  const Real = Date, shift = ${NOW} - Real.now();
  window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [Real.now() + shift])); } static now() { return Real.now() + shift; } };
  const text = (n) => fetch('/__perf/' + n).then((r) => r.text());
  const cbs = new Map(); let next = 1;
  const on = new Map();
  const perf = (window.__perf = { calls: {}, bytes: 0, eventBytes: 0, unknown: [], long: [] });
  const answers = {
    get_snapshot: () => text('start.json'), get_settings: () => text('settings.json'),
    save_settings: () => text('settings.json'), list_sources: () => text('sources.json'),
    get_news: () => text('news.json'), engine_command: () => '{"ok":true,"message":null}',
    get_feeds: () => '[]', get_clip_sources: () => '[]', list_linear_channels: () => '${start.snapshot ? '{"rev":1,"channels":[]}' : '[]'}', team_catalog: () => '[]',
    game_detail: () => 'null', source_count: async () => String(JSON.parse(await text('sources.json')).sources.length),
    get_display_mode: () => '{"gameMode":{"detected":false,"reason":null},"width":1440,"height":900}',
  };
  const invoke = async (cmd, a) => {
    if (cmd === 'plugin:event|listen') { on.set(a.event, [...(on.get(a.event) ?? []), a.handler]); return a.handler; }
    if (cmd.startsWith('plugin:')) return Promise.reject('not in the harness');
    perf.calls[cmd] = (perf.calls[cmd] ?? 0) + 1;
    const f = answers[cmd];
    if (!f) { if (!perf.unknown.includes(cmd)) perf.unknown.push(cmd); return Promise.reject('not in the harness'); }
    const body = await f();
    perf.bytes += body.length;
    return JSON.parse(body);
  };
  window.__TAURI_INTERNALS__ = {
    invoke, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: (cb) => { const id = next++; cbs.set(id, cb); return id; },
    unregisterCallback: (id) => cbs.delete(id), convertFileSrc: (p) => p,
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (e, id) => on.set(e, (on.get(e) ?? []).filter((x) => x !== id)) };
  let lines = null, at = 0;
  perf.load = async () => { lines = (await text('events.tsv')).split('\\n').filter(Boolean).map((l) => { const [s, name, ...r] = l.split('\\t'); return [Number(s), name, r.join('\\t')]; }); return lines.length; };
  /** Send every event of the next recorded second, as the shell's loop does. */
  perf.step = () => {
    if (at >= lines.length) return 0;
    const s = lines[at][0];
    for (; at < lines.length && lines[at][0] === s; at++) {
      const [, name, body] = lines[at];
      perf.eventBytes += body.length;
      for (const id of on.get(name) ?? []) cbs.get(id)?.({ event: name, id, payload: JSON.parse(body) });
    }
    return s;
  };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) perf.long.push(e.duration); }).observe({ type: 'longtask', buffered: true });
  const ready = '.thumb-art';
  const look = () => { if (document.querySelector(ready)) requestAnimationFrame(() => (perf.ready = performance.now())); else requestAnimationFrame(look); };
  requestAnimationFrame(look);
})();`;

const profile = mkdtempSync(join(tmpdir(), 'ez-perf-'));
const chrome = spawn(
  process.env.CHROME ?? '/opt/google/chrome/chrome',
  [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    '--enable-precise-memory-info',
    `--host-resolver-rules=MAP ezlogo.localhost 127.0.0.1:${port}, MAP ezimg.localhost 127.0.0.1:${port}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
const wsUrl = await new Promise((ok, fail) => {
  let buf = '';
  const t = setTimeout(() => fail(new Error('Chrome did not start')), 20000);
  chrome.stderr.on('data', (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) (clearTimeout(t), ok(m[1]));
  });
  chrome.on('exit', () => fail(new Error(`Chrome exited: ${buf}`)));
});
const ws = new WebSocket(wsUrl);
await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)));
let id = 0;
const pending = new Map();
const errors = [];
let received = [];
let cancelled = [];
const asked = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.fail(new Error(JSON.stringify(m.error)));
    else p.ok(m.result);
  } else if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  } else if (m.method === 'Network.requestWillBeSent') {
    asked.set(m.params.requestId, m.params.request.url);
  } else if (m.method === 'Network.loadingFailed') {
    if (asked.get(m.params.requestId)?.startsWith(base)) cancelled.push(asked.get(m.params.requestId));
  } else if (m.method === 'Network.responseReceived') {
    received.push({ id: m.params.requestId, url: m.params.response.url, bytes: 0 });
  } else if (m.method === 'Network.dataReceived') {
    const r = received.find((x) => x.id === m.params.requestId);
    if (r) r.bytes += m.params.dataLength;
  }
  // `Fetch.requestPaused` is left unanswered: a stream that is still connecting.
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 2) => Number(n.toFixed(d));
/** Self time and time with everything called, by function name, in ms. */
const profileTimes = ({ nodes, samples, timeDeltas }) => {
  const byId = new Map(nodes.map((n) => [n.id, { ...n, self: 0 }]));
  samples.forEach((s, i) => (byId.get(s).self += timeDeltas[i] / 1000));
  const self = new Map();
  const all = new Map();
  const add = (map, name, ms) => map.set(name, (map.get(name) ?? 0) + ms);
  const walk = (n, open) => {
    const name = n.callFrame.functionName || '(anonymous)';
    const outer = !open.has(name);
    if (outer) open.add(name);
    const ms = (n.children ?? []).reduce((sum, c) => sum + walk(byId.get(c), open), n.self);
    if (outer) (open.delete(name), add(all, name, ms));
    add(self, name, n.self);
    return ms;
  };
  walk(byId.get(nodes[0].id), new Set());
  const top = (map, n) =>
    [...map]
      .filter(([name]) => !/^\((idle|program|root|garbage)/.test(name))
      .sort((a, b) => b[1] - a[1])
      .slice(0, n);
  return { self: top(self, 25), all: top(all, 60) };
};
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

measure: try {
  const raw = (method, params = {}, sessionId) =>
    new Promise(
      (ok, fail) => (
        pending.set(++id, { ok, fail }),
        ws.send(JSON.stringify({ id, method, params, sessionId }))
      ),
    );
  const { targetId } = await raw('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await raw('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => raw(method, params, sessionId);
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await Promise.all([
    send('Page.enable'),
    send('Runtime.enable'),
    send('Performance.enable'),
    send('Network.enable'),
    send('Profiler.enable'),
  ]);
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
  await send('Emulation.setDeviceMetricsOverride', {
    width: SIZE.w,
    height: SIZE.h,
    deviceScaleFactor: SIZE.scale,
    mobile: MOBILE,
  });
  if (MOBILE) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: SHELL });
  const metrics = async () =>
    Object.fromEntries((await send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const url = `${base}?mobile=${MOBILE ? 1 : 0}`;
  const waitFor = async (expr, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await run(expr)) return;
    const seen = await run(
      `JSON.stringify({ perf: window.__perf, body: document.body?.innerText.slice(0, 300), classes: [...new Set([...document.querySelectorAll('[class]')].map((e) => String(e.className?.baseVal ?? e.className)))].slice(0, 60) })`,
    );
    throw new Error(`timed out: ${expr}\n${seen}\n${errors.join('\n')}`);
  };

  // ---- cold start ----
  const loads = [];
  let again = 0;
  while (loads.length < LOADS) {
    await send('Page.navigate', { url: 'about:blank' });
    received = [];
    cancelled = [];
    const m0 = await metrics();
    await send('Page.navigate', { url });
    try {
      await waitFor('window.__perf?.ready > 0', 4000);
    } catch (e) {
      // Now and then a Chrome that just started cancels all requests of a page, also before any of its
      // scripts ran. Such a load is done again.
      if (!cancelled.length || ++again > 2) throw e;
      console.log(`Chrome cancelled ${cancelled.length} requests of this load, loading again`);
      continue;
    }
    const got = received.filter((r) => r.url.startsWith(base) && !r.url.includes('/__perf/'));
    const m = await metrics();
    const kind = (ext) =>
      got.filter((r) => new URL(r.url).pathname.endsWith(ext)).reduce((n, r) => n + r.bytes, 0) / 1000;
    loads.push({
      ...(await run(
        `({ ready: __perf.ready, paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0 })`,
      )),
      script: (m.ScriptDuration - (m.ScriptDuration >= m0.ScriptDuration ? m0.ScriptDuration : 0)) * 1000,
      js: kind('.js'),
      css: kind('.css'),
    });
  }
  const start = Object.fromEntries(
    Object.keys(loads[0]).map((k) => [k, round(median(loads.map((l) => l[k])), 1)]),
  );
  console.log(`\n== ${MOBILE ? 'mobile, CPU 4x slower' : 'desktop'}: cold start, median of ${LOADS}`);
  console.log(
    `first paint ${start.paint} ms, board on screen ${start.ready} ms, script ${start.script} ms, JS ${start.js} KB, CSS ${start.css} KB`,
  );

  if (args.includes('--start-only')) break measure;

  // ---- one second of live updates, screen by screen ----
  await run('__perf.load()');
  const button = (name) =>
    `[...document.querySelectorAll('button,[role=tab],a')].filter((b) => !b.closest('[inert]')).find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(name)}))`;
  const press = async (name) => {
    // `paint`: from the press to the first frame painted after it. `whole`: to the last node added to the
    // page, once nothing was added for a while (a page may bring what is under the window later).
    const [paint, whole] = await run(
      `new Promise((ok) => { const b = ${button(name)}; if (!b) return ok([-1, -1]);
        let last = 0; const seen = new MutationObserver(() => { last = performance.now(); });
        seen.observe(document.body, { childList: true, subtree: true });
        const t = performance.now(); b.click();
        requestAnimationFrame(() => setTimeout(() => { const paint = performance.now() - t;
          const end = () => { if (performance.now() - Math.max(last, t) < 250) return setTimeout(end, 50); seen.disconnect(); ok([paint, last - t]); }; end(); }, 0)); })`,
    );
    if (paint < 0) throw new Error(`no button "${name}"`);
    return { paint, whole };
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const { data: png } = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(png, 'base64'));
  };
  const SCREENS = [
    ['Live', 'Live'],
    ['Multiview', 'Multiview'],
    ['News & Clips', 'News'],
    ['Settings', 'Settings'],
  ];
  const rows = [];
  console.log(
    '\n== main thread, one second of live play: quiet (nothing new, mean of 5) and scores (a new board)',
  );
  console.log(
    'screen       second  | main thread |  script |  style | layout | long tasks | worst ms | commands |  IPC KB | events KB | nodes | heap MB',
  );
  for (const [round_, [name, tab]] of SCREENS.entries()) {
    await press(tab);
    // Catch up to the quiet seconds before this screen's scoreboard, faster than real time.
    for (let s = round_ * ROUND + 1; s < (round_ + 1) * ROUND - QUIET; s++)
      (await run('__perf.step()'), await sleep(60));
    await sleep(1800);
    for (const [kind, seconds] of [
      ['quiet', QUIET],
      ['scores', 1],
    ]) {
      await run('(__perf.calls = {}, __perf.bytes = 0, __perf.eventBytes = 0, __perf.long.length = 0, 0)');
      await send('HeapProfiler.collectGarbage');
      const watch = PROFILE;
      if (watch) await send('Profiler.start');
      const a = await metrics();
      const t0 = Date.now();
      for (let s = 0; s < seconds; s++) {
        await run('__perf.step()');
        await sleep(Math.max(0, t0 + (s + 1) * 1000 - Date.now()));
      }
      const b = await metrics();
      if (watch) {
        const { self, all } = profileTimes((await send('Profiler.stop')).profile);
        const list = (rows_) => rows_.map(([n, ms]) => `${n} ${round(ms / seconds)}`).join(', ');
        console.log(`-- ${name} ${kind}, ms per second, own time: ${list(self)}`);
        console.log(`-- ${name} ${kind}, ms per second, with calls: ${list(all)}`);
        console.log(
          await run(
            `(() => { const n = {}; for (const a of document.getAnimations()) { if (a.playState !== 'running') continue; const e = a.effect, t = e.target; const k = (a.animationName ?? a.transitionProperty ?? '?') + ' on ' + t.tagName + '.' + (t.className?.baseVal ?? t.className) + (e.pseudoElement ?? '') + ' ' + [...new Set(e.getKeyframes().flatMap((f) => Object.keys(f)))].filter((x) => !['offset','computedOffset','easing','composite'].includes(x)).join('+') + ' x' + e.getComputedTiming().iterations; n[k] = (n[k] ?? 0) + 1; } return '-- running animations: ' + JSON.stringify(n, null, 1); })()`,
          ),
        );
      }
      const p = await run(
        '({ calls: __perf.calls, bytes: __perf.bytes, eventBytes: __perf.eventBytes, long: __perf.long, unknown: __perf.unknown })',
      );
      await send('HeapProfiler.collectGarbage');
      const c = await metrics();
      const per = (k) => round(((b[k] - a[k]) * 1000) / seconds);
      const row = {
        screen: name,
        kind,
        task: per('TaskDuration'),
        script: per('ScriptDuration'),
        style: per('RecalcStyleDuration'),
        layout: per('LayoutDuration'),
        long: p.long.length,
        worst: round(Math.max(0, ...p.long), 0),
        commands: round(Object.values(p.calls).reduce((x, y) => x + y, 0) / seconds),
        ipcKB: round(p.bytes / 1024 / seconds),
        eventKB: round(p.eventBytes / 1024 / seconds),
        nodes: c.Nodes,
        heapMB: round(c.JSHeapUsedSize / 1e6, 1),
        calls: p.calls,
        unknown: p.unknown,
      };
      rows.push(row);
      const cells = [
        [`${name.padEnd(12)} ${kind.padEnd(7)}`, 0],
        [`${row.task} ms`, 11],
        [row.script, 7],
        [row.style, 6],
        [row.layout, 6],
        [row.long, 10],
        [row.worst, 8],
        [row.commands, 8],
        [row.ipcKB, 7],
        [row.eventKB, 9],
        [row.nodes, 5],
        [row.heapMB, 7],
      ];
      console.log(cells.map(([v, w]) => String(v).padStart(w)).join(' | '));
    }
    await shot(`${MOBILE ? 'mobile' : 'desktop'}-${tab.toLowerCase()}`);
    if (name === 'Settings') await press(MOBILE ? 'Close' : '← ').catch(() => press('Back'));
    await sleep(900);
  }

  // ---- moving between screens ----
  const tabs = { Live: [], Multiview: [], News: [] };
  for (let i = 0; i < 5; i++)
    for (const name of Object.keys(tabs)) {
      tabs[name].push(await press(name));
      await sleep(100);
    }
  const middle = (part) =>
    Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, round(median(v.map((x) => x[part])), 1)]));
  const moves = middle('paint');
  const whole = middle('whole');
  console.log(
    `\n== press to paint, median of 5: ${Object.entries(moves)
      .map(([k, v]) => `${k} ${v} ms (all of the page added after ${whole[k]} ms)`)
      .join(', ')}`,
  );

  // ---- scrolling the Live board ----
  await press('Live');
  await sleep(1200);
  await run(
    `(() => { const f = (window.__frames = []); let last = performance.now(); const tick = (t) => { f.push(t - last); last = t; window.__raf = requestAnimationFrame(tick); }; requestAnimationFrame(tick); })()`,
  );
  const s0 = await metrics();
  for (const d of [-2400, -2400, 2400, 2400])
    await send('Input.synthesizeScrollGesture', {
      x: SIZE.w / 2,
      y: SIZE.h / 2,
      yDistance: d,
      speed: 3000,
      gestureSourceType: MOBILE ? 'touch' : 'mouse',
    });
  const s1 = await metrics();
  const frames = (await run('(cancelAnimationFrame(__raf), __frames.slice(1))')) ?? [];
  const scroll = {
    frames: frames.length,
    late: frames.filter((f) => f > 25).length,
    worst: round(Math.max(0, ...frames), 1),
    main: round((s1.TaskDuration - s0.TaskDuration) * 1000, 1),
  };
  console.log(
    `== scroll Live: ${scroll.frames} frames, ${scroll.late} late, worst ${scroll.worst} ms, main thread ${scroll.main} ms`,
  );
  const unknown = [...new Set(rows.flatMap((r) => r.unknown))];
  if (unknown.length) console.log(`commands with no recorded answer: ${unknown.join(', ')}`);
  if (errors.length) console.log(`page errors:\n${[...new Set(errors)].slice(0, 5).join('\n')}`);
  const out = opt('--json', null);
  if (out)
    writeFileSync(
      out,
      `${JSON.stringify({ ui: MOBILE ? 'mobile' : 'desktop', start, rows, moves, whole, scroll, errors }, null, 2)}\n`,
    );
} finally {
  ws.close();
  const gone = new Promise((ok) => chrome.on('exit', ok));
  chrome.kill('SIGTERM');
  await Promise.race([gone, sleep(4000)]);
  server.closeAllConnections();
  server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
