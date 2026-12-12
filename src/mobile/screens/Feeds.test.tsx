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
      <Feeds
        bridge={bridge}
        settings={DEFAULT_SETTINGS}
        now={1_000}
        onChange={onChange}
        onBack={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Actions for Yahoo Sports College Football' }));
    await user.click(screen.getByRole('menuitem', { name: 'Move up' }));
    expect(bridge.saveSettings).toHaveBeenCalled();
    const saved = (bridge.saveSettings as unknown as { mock: { calls: [{ newsFeeds: { id: string }[] }[]] } })
      .mock.calls[0]?.[0];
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

  it('a user feed can be renamed from its menu; rows have no drag handle', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    const mine = {
      id: 'user-1',
      label: 'Campus wire',
      url: 'https://example.org/rss',
      enabled: true,
      builtin: false,
    };
    const settings = { ...DEFAULT_SETTINGS, newsFeeds: [mine] };
    render(
      <Feeds bridge={bridge} settings={settings} now={1_000} onChange={vi.fn()} onBack={() => undefined} />,
    );
    expect(screen.queryByRole('button', { name: /^Reorder / })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for Campus wire' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    await user.clear(screen.getByRole('textbox', { name: 'Feed name' }));
    await user.type(screen.getByRole('textbox', { name: 'Feed name' }), 'My campus{Enter}');
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsFeeds: [{ ...mine, label: 'My campus' }] });
  });
});
