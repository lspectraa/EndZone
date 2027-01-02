/*
 * What the address of the browser preview can ask for. The app reads two of these itself, so they are
 * apart from the preview's own data, which the app never loads (ez-039).
 */

/** `demo`: in the quarterfinals. `early`: the field is not set, so every side is open. */
export const PLAYOFF_MOMENTS = ['demo', 'early'] as const;
export type PlayoffMoment = (typeof PLAYOFF_MOMENTS)[number];

/** What the Brackets button opens (ez-091). `partial`: some of it could not be read. */
export const PLAYOFFS_PREVIEWS = [
  'demo',
  'projected',
  'partial',
  'loading',
  'failed',
  'early',
  'none',
] as const;
export type PlayoffsPreview = (typeof PLAYOFFS_PREVIEWS)[number];

/** `soon`: not started. `hidden`: the stream is behind the feed. `gap`: between two bouts. */
export const CARD_MOMENTS = ['soon', 'hidden', 'walkouts', 'round', 'gap', 'title', 'final'] as const;
export type CardMoment = (typeof CARD_MOMENTS)[number];

/**
 * Capture controls for the browser preview (used by scripts/screenshots.mjs):
 * `?frame=N` starts the demo timeline at frame N, `&freeze=1` holds it there, `&logos=demo`
 * gives the fictional teams generated placeholder logos (the demo slate has none, so the
 * monogram fallback shows by default).
 */
export type PreviewState = 'live' | 'likely' | 'break' | 'half' | 'delay' | 'final';
const PREVIEW_STATES: PreviewState[] = ['live', 'likely', 'break', 'half', 'delay', 'final'];

export interface PreviewParams {
  frame: number;
  freeze: boolean;
  logos: boolean;
  /** `tiles=8`: add a synthetic eighth tile (fictional game) so 8-up layouts fill. */
  tiles8: boolean;
  /** `t1..t8=live|likely|break|half|delay|final`: force a tile's break state (0-based keys). */
  states: Map<number, PreviewState>;
  /** `kept=2,5`: finals already kept (1-based, like the mockup). */
  kept: number[];
  /** `audio=N`: director off, tile N (1-based) has the audio. */
  audio: number | null;
  /** `follow=0`: director off. The audio stays where the frame left it. */
  follow: boolean;
  /** `main=N`: feature tile N (1-based). */
  main: number | null;
  /** `promo=1`: the phone's screens show one director promotion (its stamp and Keep button). */
  promo: boolean;
  /** `provider=N`: tile N (1-based) is a provider-window source (placeholder URL). */
  provider: number | null;
  /** `screen=live|news|feeds`: the desktop shell opens on that page. */
  screen: 'live' | 'news' | 'feeds' | null;
  /**
   * `fill=N` (1–3): keep N games on (live, or the `final=countdown` final) and park the rest at
   * halftime, so the spare cells show headline lists. `fill=2` also uses the equal grid (MB1:
   * 2 live + 2 lists in Quad). 0 is off.
   */
  fill: number;
  /** `final=countdown`: tile 1 starts as a final with the close countdown. */
  finalCountdown: boolean;
  /** `nogames=1`: every tile is at halftime, so Multiview shows the empty state. */
  nogames: boolean;
  /** `wrap=1`: the day's last game has just ended, so there is a day summary (ez-065). */
  wrap: boolean;
  /** `slate=multi`: append fictional games in other sports. */
  slate: boolean;
  /** `slate=week`: those, and fictional games on the days around today (ez-070). */
  week: boolean;
  /** `champs=demo`: a made-up title game in each sport, the featured game included (ez-053). */
  champs: boolean;
  /** `playoff=demo`: a made-up playoff with its bracket, or `early`, before its teams are known (ez-090). */
  playoff: PlayoffMoment | null;
  /**
   * `playoffs=demo`: the Brackets button has made-up playoffs to open (ez-091), `projected` has more
   * of them still in the regular season, and the others are the states without a bracket. Without it
   * the button says that there is no data feed, as in the app's demo.
   */
  playoffs: PlayoffsPreview | null;
  /** `mma=round`: a made-up UFC card in that moment (`CARD_MOMENTS`) and a later PFL card (ez-038). */
  mma: CardMoment | null;
  /** `upnext=1`: nothing has started yet, so the top event is a game coming up (ez-023). */
  upnext: boolean;
  /** `channels=demo`: a fictional linear lineup for the channel grid. */
  channels: boolean;
  /** `sources=demo`: Settings › Sources starts with placeholder entries (one failing). */
  sources: boolean;
  /**
   * `checks=slow`: demo Check / Refresh and a channel's lookup take a few seconds, to capture their
   * loading states.
   */
  slowChecks: boolean;
  /** `favs=demo`: with no starred teams saved, star two of the demo slate's (team pills, Your teams). */
  favs: boolean;
  /** `feeds=failing`: the second feed that is on reports a failure (attention line, Fix it band). */
  feedFailing: boolean;
  /** `tv=1`: pretend SteamOS Game Mode was detected (ez-002). */
  tv: boolean;
  /** `setup=1`: a first run, so setup opens by itself (Blitz ez-007). */
  setup: boolean;
}

/**
 * Capture controls for the browser preview (used by scripts/screenshots.mjs and the review
 * captures): `?frame=N` starts the demo timeline at frame N, `&freeze=1` holds it there,
 * `&logos=demo` gives the fictional teams (and three demo channels) generated placeholder logos (the
 * demo slate has none, so the monogram fallback shows by default). The tile switches mirror the multiview mockup's.
 * Placeholder data only.
 */
export function previewParams(search: string): PreviewParams {
  const q = new URLSearchParams(search);
  const n = Number.parseInt(q.get('frame') ?? '', 10);
  const num = (k: string) => {
    const v = Number.parseInt(q.get(k) ?? '', 10);
    return Number.isFinite(v) && v >= 1 && v <= 8 ? v : null;
  };
  const states = new Map<number, PreviewState>();
  for (let i = 1; i <= 8; i++) {
    const v = q.get(`t${i}`) as PreviewState | null;
    if (v && PREVIEW_STATES.includes(v)) states.set(i - 1, v);
  }
  const kept = (q.get('kept') ?? '')
    .split(',')
    .map((x) => Number.parseInt(x, 10))
    .filter((x) => Number.isFinite(x) && x >= 1 && x <= 8);
  if (q.get('final') === 'countdown' && !states.has(0)) states.set(0, 'final');
  const screenRaw = q.get('screen');
  const screen = screenRaw === 'live' || screenRaw === 'news' || screenRaw === 'feeds' ? screenRaw : null;
  return {
    frame: Number.isFinite(n) && n >= 0 ? n : 0,
    freeze: q.get('freeze') === '1',
    logos: q.get('logos') === 'demo',
    tiles8: q.get('tiles') === '8',
    states,
    kept,
    audio: num('audio'),
    follow: q.get('follow') !== '0' && num('audio') == null,
    main: num('main'),
    promo: q.get('promo') === '1',
    provider: num('provider'),
    screen,
    fill: (() => {
      const v = Number.parseInt(q.get('fill') ?? '', 10);
      return Number.isFinite(v) && v >= 1 && v <= 3 ? v : 0;
    })(),
    finalCountdown: q.get('final') === 'countdown',
    nogames: q.get('nogames') === '1',
    wrap: q.get('wrap') === '1',
    slate: q.get('slate') === 'multi' || q.get('slate') === 'week',
    week: q.get('slate') === 'week',
    champs: q.get('champs') === 'demo',
    playoff: PLAYOFF_MOMENTS.find((m) => m === q.get('playoff')) ?? null,
    playoffs: PLAYOFFS_PREVIEWS.find((m) => m === q.get('playoffs')) ?? null,
    mma: CARD_MOMENTS.find((m) => m === q.get('mma')) ?? null,
    upnext: q.get('upnext') === '1',
    channels: q.get('channels') === 'demo',
    sources: q.get('sources') === 'demo',
    slowChecks: q.get('checks') === 'slow',
    favs: q.get('favs') === 'demo',
    feedFailing: q.get('feeds') === 'failing',
    tv: q.get('tv') === '1',
    setup: q.get('setup') === '1',
  };
}
