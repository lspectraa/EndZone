import { render, screen } from '@testing-library/react';
import { NoGamesOn } from './NoGamesOn';

describe('NoGamesOn', () => {
  it('tells you to press S only while there are no sources', () => {
    const { rerender } = render(<NoGamesOn parked={0} firstRun onHome={() => undefined} />);
    expect(screen.getByText('No sources yet. Press S to add one.')).toBeInTheDocument();
    rerender(<NoGamesOn parked={0} firstRun={false} onHome={() => undefined} />);
    expect(screen.queryByText(/No sources yet/)).toBeNull();
  });
});
