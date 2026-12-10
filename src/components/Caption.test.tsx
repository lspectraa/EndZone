import { render, screen } from '@testing-library/react';
import type { Caption as CaptionT } from '../types';
import { Caption } from './Caption';

// Fictional placeholder data only.
const football: CaptionT = {
  reason: 'goal_to_go',
  reasonLabel: 'Goal to go',
  kicker: "Why we're here",
  headline: 'CWT 1st & Goal at the IWS 4 · down 3 · 2:11 left',
  context: 'A touchdown takes the lead',
  content: 'live_gameplay',
  reasonText: 'Live — CWT goal to go',
};

const noHit: CaptionT = {
  reason: 'no_hitter',
  reasonLabel: 'No-hit watch',
  kicker: "Why we're here",
  headline: 'GBU leads 4-0 · no hits through 7',
  context: 'Win probability 91%',
  content: 'live_gameplay',
  reasonText: 'Live — GBU no-hit watch',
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
    expect(screen.getByText('Goal to go')).toBeInTheDocument();
  });

  it('draws an icon and a family colour for every reason', () => {
    for (const [reason, family] of [
      ['high_leverage', 'r-scoring_position'],
      ['walk_off', 'r-decider'],
      ['two_minute_drill', 'r-late'],
      ['red_zone', 'r-scoring'],
      ['ranked', 'r-upset'],
      ['favorite_team', 'r-favorite'],
      ['best_available', 'r-best'],
    ] as const) {
      const { container, unmount } = render(
        <Caption caption={{ ...football, reason }} dwell={null} delayed={false} />,
      );
      expect(container.querySelector('.caption')).toHaveClass(family);
      expect(container.querySelector('.cap-k svg')).not.toBeNull();
      unmount();
    }
  });

  it('tags a highlight, which the director discounts', () => {
    const { rerender } = render(
      <Caption
        caption={{ ...football, content: 'highlight_or_replay', reasonText: 'Highlight — CWT goal to go' }}
        dwell={null}
        delayed={false}
      />,
    );
    expect(screen.getByText('Highlight')).toBeInTheDocument();
    rerender(<Caption caption={football} dwell={null} delayed={false} />);
    expect(screen.queryByText('Highlight')).toBeNull();
  });

  it('shows switch pressure, not a dwell countdown', () => {
    render(
      <Caption
        caption={football}
        dwell={{
          onAirMs: 42000,
          barrier: 22,
          free: false,
          pressurePermille: 450,
          label: 'On air 0:42 · a cut needs +22',
        }}
        delayed={false}
      />,
    );
    const meter = screen.getByRole('progressbar', { name: 'Switch pressure' });
    expect(meter).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText('On air 0:42 · a cut needs +22')).toBeInTheDocument();
  });
});
