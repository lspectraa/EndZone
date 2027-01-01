import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64Bytes, fitCanvas, grayBytes, HlsPlayer, levelCapIndex } from './hlsPlayer';
import { liveCatchUpPlan } from './liveEdge';
import { LOUDNESS_LEVEL_MS, LOUDNESS_READY, resetLoudnessContext } from './loudness';
import { loadSourceTrim, saveSourceTrim } from './sourceTrim';

describe('levelCapIndex', () => {
  it('caps at the lowest rendition when none fit under the chosen height', () => {
    expect(levelCapIndex([{ height: 720 }, { height: 1080 }], 480)).toBe(0);
  });

  it('leaves the cap off when the limit is automatic', () => {
    expect(levelCapIndex([{ height: 720 }, { height: 1080 }], null)).toBe(-1);
  });

  it('keeps the tallest level that still fits', () => {
    expect(levelCapIndex([{ height: 480 }, { height: 720 }, { height: 1080 }], 720)).toBe(1);
  });
});

/** The encoder `grayOf` used before ez-006 PERF-1: spread into fromCharCode, then btoa. */
function spreadBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  }
  return btoa(bin);
}

function noise(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out[i] = s & 255;
  }
  return out;
}

describe('base64Bytes', () => {
  it('writes the same text as the old spread + btoa encoder for every length mod 3', () => {
    for (let n = 0; n <= 64; n++) {
      const b = noise(n, n + 7);
      expect(base64Bytes(b)).toBe(spreadBase64(b));
    }
  });

  it('matches across the old 32 K chunk edge and at sample sizes', () => {
    for (const n of [0x8000 - 1, 0x8000, 0x8000 + 1, 0x8000 + 2, 416 * 234, 1280 * 468 + 1]) {
      const b = noise(n, n);
      expect(base64Bytes(b)).toBe(spreadBase64(b));
    }
  });

  it('covers every byte value and both padding forms', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64Bytes(all)).toBe(spreadBase64(all));
    expect(base64Bytes(Uint8Array.of(255))).toBe('/w==');
    expect(base64Bytes(Uint8Array.of(255, 254))).toBe('//4=');
    expect(base64Bytes(new Uint8Array(0))).toBe('');
  });

  it("leaves the work to the webview's own encoder when it has one (ez-039)", () => {
    const bytes: Uint8Array & { toBase64?: () => string } = Uint8Array.of(1, 2, 3);
    bytes.toBase64 = () => 'its own';
    expect(base64Bytes(bytes)).toBe('its own');
  });
});

describe('grayBytes', () => {
  it('is BT.601 luma, truncated, one byte per RGBA pixel', () => {
    const rgba = [
      255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 0,
    ];
    expect(Array.from(grayBytes(rgba, 6))).toEqual([255, 0, 76, 149, 29, 18]);
  });
});

describe('fitCanvas', () => {
  it('resizes a capture canvas only when the sample size changes', () => {
    let writes = 0;
    let w = 300;
    let h = 150;
    const canvas = {
      get width() {
        return w;
      },
      set width(v: number) {
        writes++;
        w = v;
      },
      get height() {
        return h;
      },
      set height(v: number) {
        writes++;
        h = v;
      },
    };
    fitCanvas(canvas, 416, 234);
    expect([canvas.width, canvas.height, writes]).toEqual([416, 234, 2]);
    for (let i = 0; i < 10; i++) fitCanvas(canvas, 416, 234);
    expect(writes).toBe(2);
    fitCanvas(canvas, 416, 180);
    expect([canvas.width, canvas.height, writes]).toEqual([416, 180, 3]);
  });
});

describe('catchUpLive', () => {
  it('seeks a live stream that resumed behind the live edge', () => {
    const player = new HlsPlayer('https://stream.example.org/live.m3u8');
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
    Object.defineProperty(video, 'paused', { configurable: true, value: true });
    Object.defineProperty(video, 'ended', { configurable: true, value: false });
    Object.defineProperty(video, 'seekable', {
      configurable: true,
      value: { length: 1, start: () => 40, end: () => 100 },
    });
    let t = 92;
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => t,
      set: (v: number) => {
        t = v;
      },
    });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    expect(
      liveCatchUpPlan({
        currentTime: 92,
        liveSyncPosition: null,
        seekableStart: 40,
        seekableEnd: 100,
        readyState: 4,
        paused: true,
        ended: false,
      }).action,
    ).toBe('seek');
    video.dispatchEvent(new Event('loadeddata'));
    player.catchUpLive();
    expect(t).toBe(100);
    expect(play).toHaveBeenCalled();
    player.destroy();
  });

  it('does not interrupt an in-progress initial load or reload', () => {
    const player = new HlsPlayer('https://stream.example.org/live.m3u8');
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    const host = document.createElement('div');
    document.body.append(host);
    player.attach(host);
    Object.defineProperty(video, 'readyState', { configurable: true, value: 0 });
    Object.defineProperty(video, 'paused', { configurable: true, value: true });
    Object.defineProperty(video, 'ended', { configurable: true, value: false });
    const play = vi.spyOn(video, 'play').mockResolvedValue(undefined);
    const load = vi.spyOn(video, 'load').mockImplementation(() => undefined);
    player.catchUpLive();
    expect(load).not.toHaveBeenCalled();

    video.dispatchEvent(new Event('loadeddata'));
    Object.defineProperty(video, 'seekable', {
      configurable: true,
      value: { length: 1, start: () => 40, end: () => 100 },
    });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 10 });
    const reload = vi.spyOn(player as unknown as { reloadLive: () => void }, 'reloadLive');
    player.catchUpLive();
    expect(reload).toHaveBeenCalledTimes(1);
    player.catchUpLive();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalled();
    player.destroy();
    host.remove();
  });
});

describe('reloadAtLiveEdge (ez-054)', () => {
  const started = () => {
    const player = new HlsPlayer('https://stream.example.org/live.m3u8');
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    vi.spyOn(video, 'play').mockResolvedValue(undefined);
    vi.spyOn(video, 'load').mockImplementation(() => undefined);
    const hls = { stopLoad: vi.fn(), loadSource: vi.fn(), startLoad: vi.fn(), destroy: vi.fn() };
    (player as unknown as { hls: typeof hls }).hls = hls;
    return { player, video, hls };
  };

  it('loads the stream again from its live edge, also after a reload that brought no picture', () => {
    const { player, hls } = started();
    expect(player.reloadAtLiveEdge()).toBe(true);
    expect(hls.loadSource).toHaveBeenCalledWith('https://stream.example.org/live.m3u8');
    expect(hls.startLoad).toHaveBeenCalledWith(-1);
    expect(player.reloadAtLiveEdge()).toBe(true);
    expect(hls.loadSource).toHaveBeenCalledTimes(2);
    player.destroy();
    expect(player.reloadAtLiveEdge()).toBe(false);
  });

  it('has nothing to reload once the stream failed', () => {
    const { player, video, hls } = started();
    player.onError(() => undefined);
    video.dispatchEvent(new Event('error'));
    expect(player.reloadAtLiveEdge()).toBe(false);
    expect(hls.loadSource).not.toHaveBeenCalled();
    player.destroy();
  });
});

describe('captureFrame bands (ez-006 PERF-3)', () => {
  it('skips the OCR bands when asked, and still sends the motion sample', () => {
    const ctx = {
      drawImage: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
      })),
    };
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
    try {
      const player = new HlsPlayer('https://stream.example.org/live.m3u8');
      const video = (player as unknown as { video: HTMLVideoElement }).video;
      Object.defineProperty(video, 'readyState', { value: 4 });
      Object.defineProperty(video, 'videoWidth', { value: 1280 });
      Object.defineProperty(video, 'videoHeight', { value: 720 });

      const lean = player.captureFrame({ bands: false });
      expect(lean).toMatchObject({ width: 416, height: 234 });
      expect(lean?.ocr).toBeUndefined();
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
      expect(ctx.getImageData).toHaveBeenCalledTimes(1);

      ctx.drawImage.mockClear();
      ctx.getImageData.mockClear();
      const full = player.captureFrame();
      expect(full?.gray).toBe(lean?.gray);
      expect(full?.ocr).toMatchObject({ width: 1280, top_frac: 0.35, bottom_frac: 0.3 });
      // One motion draw plus the top and bottom band draws, and a read of each canvas.
      expect(ctx.drawImage).toHaveBeenCalledTimes(3);
      expect(ctx.getImageData).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('native loudness trim (ez-057)', () => {
  afterEach(() => {
    localStorage.removeItem('endzone.sourceTrim');
    resetLoudnessContext();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  class FakeParam {
    value = 0;
    setTargetAtTime = vi.fn();
  }
  class FakeNode {
    connect = vi.fn();
    disconnect = vi.fn();
    fftSize = 1024;
    type = '';
    curve: Float32Array | null = null;
    frequency = new FakeParam();
    Q = new FakeParam();
    threshold = new FakeParam();
    knee = new FakeParam();
    ratio = new FakeParam();
    attack = new FakeParam();
    release = new FakeParam();
    gain = new FakeParam();
    getFloatTimeDomainData = vi.fn((buf: Float32Array) => buf.fill(0.01));
  }
  class FakeAudioContext {
    state: AudioContextState = 'running';
    currentTime = 0;
    sampleRate = 48000;
    destination = {};
    gains: FakeNode[] = [];
    resume = vi.fn(async () => undefined);
    createMediaElementSource = vi.fn(() => new FakeNode());
    createAnalyser = vi.fn(() => new FakeNode());
    createDynamicsCompressor = vi.fn(() => new FakeNode());
    createBiquadFilter = vi.fn(() => new FakeNode());
    createWaveShaper = vi.fn(() => new FakeNode());
    createGain = vi.fn(() => {
      const node = new FakeNode();
      this.gains.push(node);
      return node;
    });
  }
  const stubAudio = (ctx: FakeAudioContext) =>
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          return ctx;
        }
      },
    );
  /** A player whose stream has loaded and plays, on the page. */
  const playing = (url: string, muted: boolean) => {
    const player = new HlsPlayer(url);
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    const host = document.createElement('div');
    document.body.append(host);
    player.attach(host);
    player.setMuted(muted);
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    video.src = url;
    video.dispatchEvent(new Event('loadeddata'));
    return {
      player,
      video,
      end: () => {
        player.destroy();
        host.remove();
      },
    };
  };

  it('applies remembered trim on a cross-origin stream and keeps mute on the element', () => {
    const url = 'https://stream.example.org/live.m3u8';
    saveSourceTrim(url, 0.5);
    const player = new HlsPlayer(url);
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    const host = document.createElement('div');
    document.body.append(host);
    player.attach(host);
    player.setVolume(0.8);
    video.src = url;
    video.dispatchEvent(new Event('loadeddata'));
    expect(player.loudnessActive).toBe(false);
    expect(video.volume).toBeCloseTo(0.4, 5);
    player.setMuted(true);
    expect(video.muted).toBe(true);
    player.setVolume(1);
    expect(video.volume).toBeCloseTo(0.5, 5);
    player.destroy();
    host.remove();
  });

  it('does not overwrite a learned trim with the default gain on early destroy', () => {
    const url = 'blob:https://endzone.local/live';
    saveSourceTrim(url, 0.5);
    stubAudio(new FakeAudioContext());
    const player = new HlsPlayer(url);
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    const host = document.createElement('div');
    document.body.append(host);
    player.attach(host);
    video.src = url;
    video.dispatchEvent(new Event('loadeddata'));
    player.setMuted(true);
    player.destroy();
    host.remove();
    vi.unstubAllGlobals();
    expect(loadSourceTrim(url)).toBe(0.5);
  });

  it('keeps element audio when the audio context stays suspended (ez-057)', async () => {
    const url = 'blob:https://endzone.local/live';
    const ctx = new FakeAudioContext();
    ctx.state = 'suspended';
    ctx.resume = vi.fn(async () => {
      throw new Error('blocked');
    });
    stubAudio(ctx);
    const player = new HlsPlayer(url);
    const video = (player as unknown as { video: HTMLVideoElement }).video;
    const host = document.createElement('div');
    document.body.append(host);
    player.attach(host);
    player.setMuted(false);
    player.setVolume(0.8);
    video.src = url;
    video.dispatchEvent(new Event('loadeddata'));
    await Promise.resolve();
    expect(player.loudnessActive).toBe(false);
    expect(video.muted).toBe(false);
    expect(video.volume).toBeCloseTo(0.8, 5);
    expect(ctx.createMediaElementSource).not.toHaveBeenCalled();
    player.destroy();
    host.remove();
  });

  it('starts a leveled stream at its remembered trim (ez-082)', () => {
    const url = 'blob:https://endzone.local/live';
    saveSourceTrim(url, 6);
    const ctx = new FakeAudioContext();
    stubAudio(ctx);
    const one = playing(url, false);
    expect(one.player.loudnessActive).toBe(true);
    expect(ctx.gains[0]?.gain.value).toBeCloseTo(6, 5);
    one.end();
  });

  it('measures a muted tile while another is heard, so its level is right when it gets the audio (ez-082)', () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    stubAudio(ctx);
    const heard = playing('blob:https://endzone.local/1', false);
    const waiting = playing('blob:https://endzone.local/2', true);
    const output = ctx.gains[4];
    expect(waiting.player.loudnessActive).toBe(true);
    expect(waiting.video.muted).toBe(false);
    expect(output?.gain.value).toBe(0);
    vi.advanceTimersByTime(LOUDNESS_LEVEL_MS * LOUDNESS_READY);
    waiting.player.setMuted(false);
    heard.player.setMuted(true);
    expect(output?.gain.value).toBe(1);
    waiting.end();
    heard.end();
    // -40 dB came in, so about 17 dB were added and remembered.
    expect(loadSourceTrim('blob:https://endzone.local/2')).toBeCloseTo(7.08, 1);
  });

  it('mutes every element when all the sound is off (ez-082)', () => {
    stubAudio(new FakeAudioContext());
    const one = playing('blob:https://endzone.local/1', false);
    const two = playing('blob:https://endzone.local/2', true);
    one.player.setMuted(true);
    expect([one.video.muted, two.video.muted]).toEqual([true, true]);
    one.end();
    two.end();
  });
});
