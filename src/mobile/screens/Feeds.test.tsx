import { render, screen, waitFor, within } from '@testing-library/react';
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

  it('the failing band with Fix it, Check all, and Where stories show', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    vi.mocked(bridge.getFeeds).mockResolvedValue([
      {
        id: 'yahoo-cfb',
        label: 'Yahoo Sports College Football',
        host: 'sports.yahoo.com',
        builtin: true,
        enabled: true,
        sport: 'college_football',
        team: null,
        order: 1,
        state: 'failing',
        reason: null,
        lastOkAt: null,
        items: 0,
        hasImages: false,
      },
    ]);
    vi.mocked(bridge.saveSettings).mockImplementation(async (patch) => ({ ...DEFAULT_SETTINGS, ...patch }));
    const onChange = vi.fn();
    render(
      <Feeds
        bridge={bridge}
        settings={DEFAULT_SETTINGS}
        now={1_000}
        onChange={onChange}
        onBack={() => undefined}
      />,
    );
    const band = await screen.findByText(/isn't working/);
    expect(band.closest('p')).toHaveTextContent(
      "Yahoo Sports College Football isn't working. sports.yahoo.com didn't answer.",
    );
    await user.click(screen.getByRole('button', { name: 'Fix it' }));
    expect(document.activeElement?.id).toBe('feed-row-yahoo-cfb');

    await user.click(screen.getByRole('button', { name: 'Check all' }));
    expect(bridge.refreshNews).toHaveBeenCalledWith();

    const where = screen.getByRole('region', { name: 'Where stories show' });
    const live = within(where).getByRole('switch', { name: /Headlines on Live/ });
    expect(live).toHaveAttribute('aria-checked', String(DEFAULT_SETTINGS.newsOnLive));
    await user.click(live);
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsOnLive: !DEFAULT_SETTINGS.newsOnLive });
    await user.click(within(where).getByRole('switch', { name: /Fill spare multiview tiles/ }));
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsFillTiles: !DEFAULT_SETTINGS.newsFillTiles });
    const pictures = within(where).getByRole('switch', { name: /Pictures on mobile data/ });
    expect(pictures).toHaveAttribute('aria-checked', 'false');
    await user.click(pictures);
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsImagesOnMetered: true });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ newsImagesOnMetered: true }));
  });

  it('a switch whose save is refused stays put and says why (2026-12-12 E6)', async () => {
    const user = userEvent.setup();
    const bridge = mockBridge();
    vi.mocked(bridge.saveSettings).mockRejectedValue(new Error('Settings could not be saved'));
    const onChange = vi.fn();
    render(
      <Feeds
        bridge={bridge}
        settings={DEFAULT_SETTINGS}
        now={1_000}
        onChange={onChange}
        onBack={() => undefined}
      />,
    );
    const where = screen.getByRole('region', { name: 'Where stories show' });
    const pictures = within(where).getByRole('switch', { name: /Pictures on mobile data/ });
    await user.click(pictures);
    expect(bridge.saveSettings).toHaveBeenLastCalledWith({ newsImagesOnMetered: true });
    const live = document.querySelector('[aria-live="polite"]');
    await waitFor(() => expect(live).toHaveTextContent('Settings could not be saved'));
    expect(pictures).toHaveAttribute('aria-checked', 'false');
    expect(onChange).not.toHaveBeenCalled();
  });
});
