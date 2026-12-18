import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { App } from '../App';
import { ageWords } from '../lib/format';
import { streamErrorMessage, STREAM_ERRORS } from '../players/hlsPlayer';
import { mockBridge, snapshot } from '../test/fixtures';
import type { DataStatus } from '../types';
import { FeedStatus } from './FeedStatus';

// Shapes produced by the core's health::DataStatus (placeholder host names only).
const statuses = {
  offline: {
    kind: 'offline',
    severity: 'warning',
    title: 'Offline',
    message:
      "Can't reach api.example.org. Scores on screen are from the last good update. Check your connection.",
    retryInMs: 25_000,
    dataAgeMs: 135_000,
    actions: ['retry_now'],
  },
  rateLimited: {
    kind: 'rate_limited',
    severity: 'warning',
    title: 'Rate limited',
    message: 'api.example.org asked EndZone to slow down, so polling is paused. No scores yet.',
    retryInMs: 60_000,
    dataAgeMs: null,
    actions: ['retry_now'],
  },
  refused: {
    kind: 'adapter_error',
    severity: 'warning',
    title: 'Data error',
    message:
      'api.example.org answered 403. Scores on screen are from the last good update. EndZone will retry.',
    retryInMs: 15_000,
    dataAgeMs: 20_000,
    actions: ['retry_now'],
  },
  adapterError: {
    kind: 'adapter_error',
    severity: 'warning',
    title: 'Data error',
    message:
      'api.example.org answered 503. Scores on screen are from the last good update. EndZone will retry.',
    retryInMs: 0,
    dataAgeMs: 45_000,
    actions: ['retry_now'],
  },
  noGames: {
    kind: 'no_games',
    severity: 'info',
    title: 'No games today',
    message:
      "ESPN site API lists no games on today's slate. EndZone keeps checking; your streams still play.",
    retryInMs: null,
    dataAgeMs: 5_000,
    actions: [],
  },
  noAdapter: {
    kind: 'no_adapter',
    severity: 'info',
    title: 'Streams only',
    message:
      'No data adapter is set up, so there are no scores and the director is idle. Turn on the ESPN site API in Settings › Data.',
    retryInMs: null,
    dataAgeMs: null,
    actions: ['open_settings'],
  },
} satisfies Record<string, DataStatus>;

describe('FeedStatus', () => {
  it.each(Object.entries(statuses))(
    '%s: says what happened and offers its recovery',
    (_name, s: DataStatus) => {
      const onRetry = vi.fn();
      const onSettings = vi.fn();
      render(<FeedStatus status={s} onRetry={onRetry} onSettings={onSettings} />);
      const box = screen.getByRole(s.severity === 'error' ? 'alert' : 'status');
      expect(box).toHaveTextContent(s.title);
      expect(box).toHaveTextContent(s.message);
      expect(box).toHaveAttribute('data-kind', s.kind);
      expect(screen.queryByRole('button', { name: 'Retry now' }) != null).toBe(
        s.actions.includes('retry_now'),
      );
      expect(screen.queryByRole('button', { name: 'Open settings' }) != null).toBe(
        s.actions.includes('open_settings'),
      );
      // Never a URL path or query, never a key.
      expect(box.textContent).not.toMatch(/https?:|\/|\?|key-not-real/);
    },
  );

  it('shows data age and the next retry in mm:ss', () => {
    render(<FeedStatus status={statuses.offline} onRetry={vi.fn()} onSettings={vi.fn()} />);
    const box = screen.getByRole('status');
    expect(box).toHaveTextContent('Last update 2:15 ago');
    expect(box).toHaveTextContent('retrying in 0:25');
    expect(box).toHaveAttribute('title', expect.stringContaining('Offline'));
  });

  it('a refused request counts down to its retry', () => {
    render(<FeedStatus status={statuses.refused} onRetry={vi.fn()} onSettings={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('retrying in 0:15');
    expect(screen.getByRole('status')).toHaveTextContent('Last update just now');
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
  });

  it('ageWords', () => {
    expect(ageWords(59_000)).toBe('just now');
    expect(ageWords(61_000)).toBe('1:01 ago');
  });
});

describe('FeedStatus in the app', () => {
  it('sits at the bottom of the screen, outside the nav', async () => {
    const bridge = mockBridge(snapshot({ mode: 'live', dataStatus: statuses.offline }));
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    const notice = document.querySelector('.feed-status');
    expect(notice).not.toBeNull();
    if (notice == null) return;
    expect(notice.closest('header, nav')).toBeNull();
    expect(notice).toHaveTextContent('Offline');
  });

  it('is absent when the feed is healthy', async () => {
    const bridge = mockBridge(snapshot());
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    expect(document.querySelector('.feed-status')).toBeNull();
  });

  it('Retry now asks the shell to poll; Open settings opens the settings panel', async () => {
    const user = userEvent.setup();
    const retryBridge = mockBridge(snapshot({ mode: 'live', dataStatus: statuses.refused }));
    const retry = render(<App bridge={retryBridge} />);
    await waitFor(() => expect(retryBridge.getSettings).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(retryBridge.retryData).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
    retry.unmount();
    const bridge = mockBridge(snapshot({ mode: 'live', dataStatus: statuses.noAdapter }));
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('Retry now on a connection failure dismisses it', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge(snapshot({ mode: 'live', dataStatus: statuses.offline }));
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    expect(document.querySelector('.feed-status')).toHaveTextContent("Can't reach");
    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(bridge.retryData).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.feed-status')).toBeNull();
  });

  it('a failed retry becomes a toast', async () => {
    const bridge = mockBridge(snapshot({ mode: 'live', dataStatus: statuses.offline }));
    vi.mocked(bridge.retryData).mockRejectedValueOnce(new Error('No data adapter to retry'));
    const user = userEvent.setup();
    render(<App bridge={bridge} />);
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(await screen.findByText('No data adapter to retry')).toBeInTheDocument();
  });
});

describe('stream error messages', () => {
  it('map hls.js and media element errors to plain words without the URL', () => {
    expect(streamErrorMessage('networkError')).toBe(STREAM_ERRORS.network);
    expect(streamErrorMessage(2)).toBe(STREAM_ERRORS.network);
    expect(streamErrorMessage(4)).toBe(STREAM_ERRORS.unsupported); // MEDIA_ERR_SRC_NOT_SUPPORTED
    expect(streamErrorMessage('mediaError')).toBe(STREAM_ERRORS.media);
    expect(streamErrorMessage('muxError')).toBe(STREAM_ERRORS.other);
    expect(streamErrorMessage('networkError', 'manifestLoadError', 404)).toBe(STREAM_ERRORS.notFound);
    expect(streamErrorMessage('networkError', 'manifestLoadError', 403)).toBe(
      'The server refused the stream (HTTP 403).',
    );
    expect(streamErrorMessage('networkError', 'manifestLoadError', 500)).toBe(
      `${STREAM_ERRORS.network} The server responded with HTTP 500.`,
    );
    expect(streamErrorMessage('networkError', 'manifestParsingError')).toBe(STREAM_ERRORS.playlist);
    expect(streamErrorMessage('networkError', 'manifestLoadTimeOut')).toBe(STREAM_ERRORS.timeout);
    expect(streamErrorMessage('mediaError', 'bufferAddCodecError')).toBe(STREAM_ERRORS.codec);
    expect(streamErrorMessage('networkError', 'keyLoadError', 401)).toBe(
      `${STREAM_ERRORS.encrypted} The server responded with HTTP 401.`,
    );
    expect(streamErrorMessage('networkError', 'keyLoadTimeOut')).toBe(STREAM_ERRORS.encrypted);
    // Dec 9 audit E7: the desktop shows these too.
    for (const m of Object.values(STREAM_ERRORS)) expect(m).not.toMatch(/phone/i);
    for (const m of [
      ...Object.values(STREAM_ERRORS),
      streamErrorMessage('networkError', 'manifestLoadError', 404),
      streamErrorMessage('networkError', 'https://secret.example/a.m3u8'),
    ]) {
      expect(m).not.toMatch(/https?:/);
    }
  });
});
