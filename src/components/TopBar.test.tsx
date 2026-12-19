import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { KEY } from '../lib/keyShortcuts';
import { TopBar } from './TopBar';

function bar(screenName: 'home' | 'watch' | 'news' | 'feeds' = 'watch') {
  return render(
    <TopBar
      mode="demo"
      sourceCount={0}
      onSources={() => undefined}
      onSettings={() => undefined}
      onHome={() => undefined}
      onWatch={() => undefined}
      onNews={() => undefined}
      screen={screenName}
      railOpen
      onToggleRail={() => undefined}
    />,
  );
}

describe('TopBar', () => {
  it('the LIVE plate toggles the score banner on the multiview', () => {
    const onToggleLiveBanner = vi.fn();
    const { rerender } = render(
      <TopBar
        mode="demo"
        sourceCount={0}
        onSources={() => undefined}
        onSettings={() => undefined}
        onHome={() => undefined}
        onWatch={() => undefined}
        onNews={() => undefined}
        screen="watch"
        railOpen
        onToggleRail={() => undefined}
        liveBanner
        onToggleLiveBanner={onToggleLiveBanner}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Hide live scores' }));
    expect(onToggleLiveBanner).toHaveBeenCalledOnce();
    rerender(
      <TopBar
        mode="demo"
        sourceCount={0}
        onSources={() => undefined}
        onSettings={() => undefined}
        onHome={() => undefined}
        onWatch={() => undefined}
        onNews={() => undefined}
        screen="home"
        railOpen
        onToggleRail={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: /live scores/i })).toBeNull();
  });

  it('three nav items with aria-current', () => {
    bar('watch');
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Live', 'Multiview', 'News']);
    expect(within(nav).getByRole('button', { name: 'Multiview' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('button', { name: 'Live' })).not.toHaveAttribute('aria-current');
    expect(within(nav).getByRole('button', { name: 'News' })).toHaveAttribute('aria-keyshortcuts', KEY.news);
    bar('feeds');
    const news = screen.getAllByRole('button', { name: 'News' });
    expect(news[1]).toHaveAttribute('aria-current', 'page');
    expect(screen.getAllByRole('button', { name: 'Multiview' })[1]).not.toHaveAttribute('aria-current');
  });

  it('leaves Linux, Android and the browser on the current bar', () => {
    bar();
    const header = document.querySelector('header.top');
    expect(header).not.toHaveAttribute('data-tauri-drag-region');
    expect(screen.queryByRole('button', { name: 'Minimize' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Maximize' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('puts straight caption buttons on Windows and a drag region on Windows and macOS', () => {
    const onMinimize = vi.fn();
    const onToggleMaximize = vi.fn();
    const onClose = vi.fn();
    const { unmount } = render(
      <TopBar
        mode="demo"
        sourceCount={1}
        onSources={() => undefined}
        onSettings={() => undefined}
        onHome={() => undefined}
        onWatch={() => undefined}
        onNews={() => undefined}
        screen="home"
        railOpen={false}
        onToggleRail={() => undefined}
        titlebar="windows"
        windowFocused
        onMinimize={onMinimize}
        onToggleMaximize={onToggleMaximize}
        onClose={onClose}
      />,
    );
    const header = document.querySelector('header.top');
    expect(header).toHaveAttribute('data-tauri-drag-region', 'deep');
    expect(header).toHaveAttribute('data-focused', '1');
    expect(header?.querySelector('.win-rule')).not.toBeNull();
    const names = ['Minimize', 'Maximize', 'Close'] as const;
    const buttons = names.map((name) => screen.getByRole('button', { name }));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([...names]);
    for (const b of buttons) {
      expect(b).not.toHaveAttribute('data-tauri-drag-region');
      expect(b.querySelector('svg')).toHaveAttribute('width', '12');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    fireEvent.click(screen.getByRole('button', { name: 'Maximize' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onMinimize).toHaveBeenCalledOnce();
    expect(onToggleMaximize).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    unmount();

    const restored = render(
      <TopBar
        mode="demo"
        sourceCount={1}
        onSources={() => undefined}
        onSettings={() => undefined}
        onHome={() => undefined}
        onWatch={() => undefined}
        onNews={() => undefined}
        screen="home"
        railOpen={false}
        onToggleRail={() => undefined}
        titlebar="windows"
        maximized
        windowFocused={false}
      />,
    );
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Maximize' })).toBeNull();
    expect(restored.container.querySelector('header.top')).toHaveAttribute('data-focused', '0');
    restored.unmount();

    const mac = render(
      <TopBar
        mode="demo"
        sourceCount={1}
        onSources={() => undefined}
        onSettings={() => undefined}
        onHome={() => undefined}
        onWatch={() => undefined}
        onNews={() => undefined}
        screen="home"
        railOpen={false}
        onToggleRail={() => undefined}
        titlebar="macos"
      />,
    );
    expect(mac.container.querySelector('header.top')).toHaveAttribute('data-tauri-drag-region', 'deep');
    expect(within(mac.container).queryByRole('button', { name: 'Minimize' })).toBeNull();
    expect(within(mac.container).queryByRole('button', { name: 'Close' })).toBeNull();
    expect(within(mac.container).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });

  it('does not add a second double-click maximize', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'TopBar.tsx'), 'utf8');
    const controls = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'WindowControls.tsx'), 'utf8');
    expect(src + controls).not.toMatch(/onDoubleClick|dblclick|internal_toggle_maximize/);
    expect(src).toContain("data-tauri-drag-region={drag ? 'deep' : undefined}");
  });
});
