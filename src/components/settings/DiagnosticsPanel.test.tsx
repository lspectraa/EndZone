import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { snapshot, tile, game } from '../../test/fixtures';
import { DIAG_TEXT } from '../../lib/diagnostics';
import { recordDiagEvent, resetDiagStore } from '../../lib/diagnosticsStore';
import { DiagnosticsPanel } from './DiagnosticsPanel';

afterEach(() => {
  cleanup();
  resetDiagStore();
});

describe('DiagnosticsPanel (ez-064)', () => {
  it('shows read-only tile delay, break state and a copy button, without stream URLs', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    recordDiagEvent({
      kind: 'freeze',
      tile: 0,
      source: 'Home',
      reason: DIAG_TEXT.freezeReason,
      at: 1,
    });
    const secret = 'https://cdn.example.org/live.m3u8?token=sekrit';
    render(
      <DiagnosticsPanel
        n="10"
        total={10}
        snap={snapshot({
          games: [game('g1')],
          tiles: [
            tile(0, 'g1', {
              picture: 'reading',
              delayMs: 6000,
              source: {
                label: 'Home',
                typeLabel: 'HLS stream URL',
                detail: secret,
                kind: { kind: 'stream_url', url: secret },
              },
            }),
          ],
        })}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'Diagnostics' })).toBeInTheDocument();
    expect(screen.getByText(/learned from picture clock/)).toBeInTheDocument();
    expect(screen.getByText(/picture Reading/)).toBeInTheDocument();
    expect(screen.queryByText(/cdn.example.org/)).toBeNull();
    expect(screen.queryByText(/sekrit/)).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: DIAG_TEXT.copy }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const report = writeText.mock.calls[0]?.[0] ?? '';
    expect(report).toContain(DIAG_TEXT.reportTitle);
    expect(report).not.toMatch(/https?:/i);
    expect(report).not.toContain('sekrit');
    expect(await screen.findByRole('status')).toHaveTextContent(DIAG_TEXT.copied);
  });

  it('lists the games that were removed, with why and when they were opened (ez-087)', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const opened = new Date(2026, 10, 14, 13, 5).getTime();
    const nextDay = opened + 20 * 3_600_000;
    const removal = { openedAt: opened, sourceRemoved: true };
    render(
      <DiagnosticsPanel
        n="10"
        total={10}
        snap={snapshot({
          games: [game('g1')],
          tiles: [tile(0, 'g1', { openedAt: opened }), tile(1, 'g1')],
          removals: [
            {
              ...removal,
              at: nextDay,
              tile: 0,
              name: 'Coldwater Tech at Ironwood State',
              reason: 'open_too_long',
            },
            { ...removal, at: nextDay + 1_000, tile: 2, name: 'Example Sports 1', reason: 'ended' },
            {
              at: nextDay + 2_000,
              tile: null,
              name: 'https://cdn.example.org/a.m3u8?token=sekrit',
              reason: 'off_board',
              openedAt: null,
              sourceRemoved: true,
            },
            {
              ...removal,
              at: nextDay + 3_000,
              tile: 3,
              name: 'Hollow Creek at Bramble U',
              reason: 'called_off',
              sourceRemoved: false,
            },
          ],
        })}
      />,
    );
    const time = new Date(opened).toLocaleString();
    const lines = [...document.querySelectorAll('.diag-events li')].map((li) => li.textContent);
    expect(lines).toHaveLength(4);
    // Newest first, and with the date, because it was not today.
    expect(lines[0]).toContain(
      `${new Date(nextDay + 3_000).toLocaleString()} · removed · tile 4 · Hollow Creek at Bramble U · the game was called off`,
    );
    expect(lines[0]).toMatch(/stays in Sources$/);
    expect(lines[1]).toMatch(/removed · Sources · \[redacted\] · the game is off the scoreboard$/);
    expect(lines[2]).toContain(`tile 3 · Example Sports 1 · the game ended · opened ${time}`);
    expect(lines[3]).toContain(`Coldwater Tech at Ironwood State · open too long · opened ${time}`);
    // Each tile says since when; one without a time says nothing.
    expect(screen.getAllByText('Opened')).toHaveLength(1);
    expect(screen.getByText(time, { selector: '.diag-tiles time' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: DIAG_TEXT.copy }));
    const report = writeText.mock.calls[0]?.[0] ?? '';
    expect(report).toContain(`Opened: ${new Date(opened).toISOString()}`);
    expect(report).toContain(
      `- ${new Date(nextDay).toISOString()} · removed · tile 1 · Coldwater Tech at Ironwood State · open too long`,
    );
    expect(report).not.toMatch(/https?:|sekrit/i);
  });

  it('keeps the removed games when the player has a lot to say (ez-087)', () => {
    for (let at = 1; at <= 40; at += 1) {
      recordDiagEvent({ kind: 'freeze', tile: 0, source: 'Home', reason: DIAG_TEXT.freezeReason, at });
    }
    const gone = { at: 0, tile: 0, openedAt: 0, sourceRemoved: true } as const;
    render(
      <DiagnosticsPanel
        n="10"
        total={10}
        snap={snapshot({ removals: [{ ...gone, name: 'Old game', reason: 'ended' }] })}
      />,
    );
    expect(screen.getByText(/Old game · the game ended/)).toBeInTheDocument();
  });

  it('says which games the user removed, and when the stream stays in Sources (ez-088)', () => {
    const gone = { tile: 0, openedAt: null, reason: 'by_user' } as const;
    render(
      <DiagnosticsPanel
        n="10"
        total={10}
        snap={snapshot({
          removals: [
            { ...gone, at: 1, name: 'Coldwater Tech at Ironwood State', sourceRemoved: true },
            { ...gone, at: 2, name: 'Example Sports 1', sourceRemoved: false },
          ],
        })}
      />,
    );
    const lines = [...document.querySelectorAll('.diag-events li')].map((li) => li.textContent);
    expect(lines[0]).toMatch(/Example Sports 1 · you removed it · stays in Sources$/);
    expect(lines[1]).toMatch(/Coldwater Tech at Ironwood State · you removed it$/);
  });

  it('falls back to execCommand copy when the clipboard API rejects', async () => {
    const user = userEvent.setup();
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
    render(
      <DiagnosticsPanel
        n="10"
        total={10}
        snap={snapshot({
          games: [game('g1')],
          tiles: [tile(0, 'g1')],
        })}
      />,
    );
    await user.click(screen.getByRole('button', { name: DIAG_TEXT.copy }));
    expect(exec).toHaveBeenCalledWith('copy');
    expect(await screen.findByRole('status')).toHaveTextContent(DIAG_TEXT.copied);
  });

  it('redacts a URL that arrives as the tile name', () => {
    render(
      <DiagnosticsPanel
        n="10"
        total={10}
        snap={snapshot({
          games: [],
          tiles: [
            tile(0, 'missing', {
              source: {
                label: 'https://cdn.example.org/live.m3u8?token=sekrit',
                typeLabel: 'HLS stream URL',
                detail: '',
                kind: { kind: 'stream_url', url: 'https://cdn.example.org/live.m3u8?token=sekrit' },
              },
            }),
          ],
        })}
      />,
    );
    expect(screen.queryByText(/cdn.example.org/)).toBeNull();
    expect(screen.queryByText(/sekrit/)).toBeNull();
    expect(screen.queryByText(/https?:/i)).toBeNull();
  });
});
