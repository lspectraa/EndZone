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
});
