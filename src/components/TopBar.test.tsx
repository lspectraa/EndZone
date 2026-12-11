import { render, screen, within } from '@testing-library/react';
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
});
