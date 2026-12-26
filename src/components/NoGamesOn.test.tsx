import { render, screen } from '@testing-library/react';
import { NoGamesOn } from './NoGamesOn';

describe('NoGamesOn', () => {
  it('only the desktop tells you to press S; phone and landscape point to Settings', () => {
    const { unmount } = render(<NoGamesOn variant="desktop" parked={0} firstRun onHome={() => undefined} />);
    expect(screen.getByText('No sources yet. Press S to add one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Home' })).toBeInTheDocument();
    unmount();
    for (const variant of ['phone', 'landscape'] as const) {
      const view = render(<NoGamesOn variant={variant} parked={0} firstRun onHome={() => undefined} />);
      expect(screen.getByText('No sources yet. Add a source in Settings.')).toBeInTheDocument();
      expect(screen.queryByText(/Press S/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Go to Live' })).toBeInTheDocument();
      view.unmount();
    }
  });
});
