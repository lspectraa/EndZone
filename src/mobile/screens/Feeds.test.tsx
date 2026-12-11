import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../bridge';
import { mockBridge } from '../../test/fixtures';
import { Feeds } from './Feeds';

describe('mobile Feeds', () => {
  it('add flow and Move up/down', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const onChange = vi.fn(async (next: typeof DEFAULT_SETTINGS) => next);
    render(
      <Feeds bridge={bridge} settings={DEFAULT_SETTINGS} now={1_000} onChange={onChange} onBack={() => undefined} />,
    );
    await user.click(screen.getByRole('button', { name: 'Actions for Yahoo Sports College Football' }));
    await user.click(screen.getByRole('menuitem', { name: 'Move up' }));
    expect(bridge.saveSettings).toHaveBeenCalled();
    const saved = (bridge.saveSettings as unknown as { mock: { calls: [{ newsFeeds: { id: string }[] }[]] } }).mock
      .calls[0]?.[0];
    expect(saved?.newsFeeds[0]?.id).toBe('yahoo-cfb');
    expect(saved?.newsFeeds[1]?.id).toBe('espn-ncf');

    await user.type(screen.getByRole('textbox', { name: 'Feed address' }), 'https://news.example.org/rss');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(bridge.checkFeed).toHaveBeenCalledWith('https://news.example.org/rss');
    expect(await screen.findByRole('button', { name: 'Add feed' })).toBeInTheDocument();
    expect(screen.getByText('More')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add feed' }));
    expect(onChange).toHaveBeenCalled();
  });
});
