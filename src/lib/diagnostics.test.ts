import { afterEach, describe, expect, it, vi } from 'vitest';
import { game, snapshot, tile } from '../test/fixtures';
import {
  DIAG_EVENT_CAP,
  DIAG_TEXT,
  copyDiagText,
  delayOrigin,
  formatDiagnosticsReport,
  redactDiagText,
  redactSource,
} from './diagnostics';
import { getDiagSnapshot, recordDiagEvent, reportTilePlayback, resetDiagStore } from './diagnosticsStore';

afterEach(() => resetDiagStore());

const SECRET_URL = 'https://cdn.example.org/live/index.m3u8?token=sekrit&key=abc123';

describe('diagnostics redaction (ez-064)', () => {
  it('strips stream URLs, query strings, tokens and passwords', () => {
    const dirty = `failed ${SECRET_URL} password=hunter2 Bearer tok_live_abc api_key=xyz`;
    const clean = redactDiagText(dirty);
    expect(clean).not.toMatch(/https?:/i);
    expect(clean).not.toMatch(/sekrit|hunter2|tok_live_abc|xyz|abc123/);
    expect(clean).not.toContain('index.m3u8');
    expect(clean).toContain('[redacted]');
  });

  it('never copies a source address, headers or video id into the redacted source', () => {
    const src = redactSource({
      label: `Home feed ${SECRET_URL}`,
      typeLabel: 'HLS stream URL',
      detail: SECRET_URL,
      kind: { kind: 'stream_url', url: SECRET_URL, headers: [['Authorization', 'Bearer secret']] },
    });
    expect(src.label).not.toMatch(/https?:/i);
    expect(src.label).not.toContain('sekrit');
    expect(JSON.stringify(src)).not.toContain('cdn.example.org');
    expect(src.kind).toBe('stream');
  });

  it('strips any URI scheme, percent-encoded URLs, credentials, bare host paths, and auth headers', () => {
    const dirty = [
      'udp://239.0.0.1:5000/live',
      'rtsp://cam.example.org/stream',
      'rtmp://edge.example.org/app/key',
      'https%3A%2F%2Fcdn.example.org%2Flive%2Findex.m3u8',
      'user:sekrit@cdn.example.org',
      'cdn.example.com/live/stream.m3u8',
      'Authorization: Basic abcdef',
      'Cookie: session=xyz',
      'sig=aaa signature=bbb key=ccc api_key=ddd apikey=eee pass=fff password=ggg token=hhh auth=iii secret=jjj session=kkk',
    ].join(' ');
    const clean = redactDiagText(dirty);
    expect(clean).not.toMatch(/udp:|rtsp:|rtmp:|https?%3A/i);
    expect(clean).not.toContain('239.0.0.1');
    expect(clean).not.toContain('sekrit');
    expect(clean).not.toContain('cdn.example.com/live');
    expect(clean).not.toContain('stream.m3u8');
    expect(clean).not.toContain('abcdef');
    expect(clean).not.toMatch(/aaa|bbb|ccc|ddd|eee|fff|ggg|hhh|iii|jjj|kkk|xyz/);
    expect(clean).toContain('[redacted]');
  });

  it('covers userinfo paths, encoded keys, quoted secrets, pwd, and local addresses', () => {
    const cases = [
      'open user:sekrit@cdn.example.org/live/stream.m3u8',
      'open user:p/assw0rd@cdn.example.org/live',
      'failed token%3Dsekrit',
      'failed token%3dsekrit2',
      'token="my secret value"',
      "password='a b c'",
      'pwd=hunter2',
      'play 192.168.1.10:8080/live/stream.m3u8',
      'play localhost:8080/stream',
    ];
    for (const dirty of cases) {
      const clean = redactDiagText(dirty);
      expect(clean, dirty).not.toMatch(
        /sekrit|p\/assw0rd|my secret value|a b c|hunter2|192\.168\.1\.10|localhost|stream\.m3u8|cdn\.example\.org\/live/,
      );
      expect(clean, dirty).toContain('[redacted]');
    }
  });
});

describe('diagnostics clipboard (ez-064)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses navigator.clipboard.writeText when it works', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await expect(copyDiagText('report')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('report');
  });

  it('falls back to a textarea copy when the clipboard API is missing or rejects', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error('denied');
        }),
      },
    });
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
    await expect(copyDiagText('fallback report')).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });
});

describe('diagnostics delay origin (ez-064)', () => {
  it('reads picture status and delayLocked', () => {
    expect(delayOrigin({ delayLocked: true, picture: 'held' })).toBe('manual');
    expect(delayOrigin({ picture: 'reading' })).toBe('picture');
    expect(delayOrigin({ picture: 'held' })).toBe('held');
    expect(delayOrigin({ picture: 'learning' })).toBe('learning');
    expect(delayOrigin({ picture: 'off' })).toBe('default');
    expect(delayOrigin({})).toBe('default');
  });
});

describe('diagnostics ring buffer (ez-064)', () => {
  it('records timestamped freeze and fallback events and drops the oldest past the cap', () => {
    for (let i = 0; i < DIAG_EVENT_CAP + 3; i += 1) {
      recordDiagEvent({
        kind: i % 2 === 0 ? 'freeze' : 'fallback',
        tile: i % 4,
        source: `Cam ${i}`,
        reason: i % 2 === 0 ? DIAG_TEXT.freezeReason : DIAG_TEXT.fallbackTrying,
        at: 1_000 + i,
      });
    }
    const { events } = getDiagSnapshot();
    expect(events).toHaveLength(DIAG_EVENT_CAP);
    expect(events[0]?.at).toBe(1_003);
    expect(events.at(-1)?.at).toBe(1_000 + DIAG_EVENT_CAP + 2);
    expect(events.some((e) => e.kind === 'freeze')).toBe(true);
    expect(events.some((e) => e.kind === 'fallback')).toBe(true);
  });

  it('redacts a URL that arrives on an event', () => {
    recordDiagEvent({
      kind: 'fallback',
      tile: 0,
      source: SECRET_URL,
      reason: `open failed ${SECRET_URL} token=abcd`,
      at: 50,
    });
    const ev = getDiagSnapshot().events[0]!;
    expect(ev.source).not.toMatch(/https?:/i);
    expect(ev.reason).not.toContain('sekrit');
    expect(ev.reason).not.toContain('abcd');
  });
});

describe('diagnostics report (ez-064)', () => {
  it('formats session, tile delay, break evidence and events without URLs', () => {
    reportTilePlayback(0, 'frozen', `stall ${SECRET_URL}`);
    recordDiagEvent({
      kind: 'freeze',
      tile: 0,
      source: 'Home',
      reason: DIAG_TEXT.freezeReason,
      at: Date.parse('2026-12-27T18:00:00.000Z'),
    });
    const g = game('g1');
    const snap = snapshot({
      games: [g],
      tiles: [
        tile(0, 'g1', {
          delayMs: 6500,
          delayLocked: false,
          picture: 'reading',
          source: {
            label: 'Home',
            typeLabel: 'HLS stream URL',
            detail: SECRET_URL,
            kind: { kind: 'stream_url', url: SECRET_URL },
          },
          brk: {
            state: 'break',
            since: 1,
            confidence: 0.81,
            cause: 'media_timeout',
            evidence: `black frame ${SECRET_URL}`,
            chip: 'Commercial',
            countdown: null,
            countdownMs: null,
            muted: true,
            halftime: false,
            mode: 'data_and_scorebug',
            backFlash: null,
          },
        }),
      ],
      featured: 0,
      audioTile: 0,
      directorOn: true,
      mode: 'live',
    });
    const text = formatDiagnosticsReport({
      snap,
      playback: getDiagSnapshot().playback,
      events: getDiagSnapshot().events,
    });
    expect(text).toContain(DIAG_TEXT.reportTitle);
    expect(text).toContain('Director: on');
    expect(text).toContain('tile 1');
    expect(text).toContain('frozen');
    expect(text).toContain('Home · stream');
    expect(text).toContain('learned from picture clock');
    expect(text).toContain('picture Reading');
    expect(text).toContain('confidence 0.81');
    expect(text).toContain('commercial');
    expect(text).toContain('freeze');
    expect(text).not.toMatch(/https?:/i);
    expect(text).not.toContain('cdn.example.org');
    expect(text).not.toContain('sekrit');
    expect(text).not.toContain('m3u8');
  });
});
