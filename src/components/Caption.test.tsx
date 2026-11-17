import { render, screen } from '@testing-library/react';
import type { Caption as CaptionT } from '../types';
import { Caption } from './Caption';

// Fictional placeholder data only.
const football: CaptionT = {
  reason: 'red_zone',
  reasonLabel: 'Red zone',
  kicker: "Why we're here",
  headline: 'CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left',
  context: "Red-zone lock on: director won't cut away mid-drive",
};

const noHit: CaptionT = {
  reason: 'no_hitter',
  reasonLabel: 'No-hit watch',
  kicker: "Why we're here",
  headline: 'GBU leads 4-0 · no hits through 7',
  context: 'Win probability 91%',
  spoilerSafe: {
    reasonLabel: 'No-hit watch',
    headline: 'No hits through 7 innings',
    context: 'A rare bid is on',
  },
};

describe('Caption', () => {
  it('uses the spoiler-safe wording only in spoiler-free mode', () => {
    const { rerender, container } = render(<Caption caption={noHit} dwell={null} delayed={false} />);
    expect(screen.getByText(noHit.headline)).toBeInTheDocument();
    expect(container.querySelector('.caption')).toHaveClass('r-no_hitter');
    expect(container.querySelector('.cap-k svg')).not.toBeNull();
    rerender(<Caption caption={noHit} dwell={null} delayed={false} spoilerFree />);
    expect(screen.queryByText(noHit.headline)).toBeNull();
    expect(screen.getByText('No hits through 7 innings')).toBeInTheDocument();
    expect(screen.getByText('A rare bid is on')).toBeInTheDocument();
    expect(screen.queryByText(/4-0|91%/)).toBeNull();
  });

  it('keeps a caption without a spoiler-safe wording as it is', () => {
    render(<Caption caption={football} dwell={null} delayed={false} spoilerFree />);
    expect(screen.getByText(football.headline)).toBeInTheDocument();
    expect(screen.getByText('Red zone')).toBeInTheDocument();
  });

  it('draws an icon for the scoring-position reason', () => {
    const { container } = render(
      <Caption
        caption={{ ...football, reason: 'scoring_position', reasonLabel: 'Scoring position' }}
        dwell={null}
        delayed={false}
      />,
    );
    expect(container.querySelector('.caption')).toHaveClass('r-scoring_position');
    expect(container.querySelector('.cap-k svg')).not.toBeNull();
  });
});
