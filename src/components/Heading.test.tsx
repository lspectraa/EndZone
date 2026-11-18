import { render, screen } from '@testing-library/react';
import { Heading } from './Heading';

describe('Heading (Endline)', () => {
  it('paints aria-hidden caps and keeps the real text for screen readers', () => {
    render(<Heading as="h1" lines={['On', 'Now']} label="On now" tone="amber" run={60} />);
    const h = screen.getByRole('heading', { level: 1, name: 'On now' });
    const paint = h.querySelector('.eh');
    expect(paint).toHaveAttribute('aria-hidden', 'true');
    expect(paint).toHaveClass('am');
    expect([...h.querySelectorAll('.ln .t')].map((n) => n.textContent)).toEqual(['ON', 'NOW']);
    expect((paint as HTMLElement).style.getPropertyValue('--run')).toBe('60px');
  });

  it('defaults to a paper h2 and joins the lines for the name', () => {
    render(<Heading lines="All games" />);
    const h = screen.getByRole('heading', { level: 2, name: 'All games' });
    expect(h.querySelector('.eh')).not.toHaveClass('am');
    expect(h.querySelector('.eh')).not.toHaveClass('go');
  });

  it('plays the entrance only when asked at mount, never on a later re-render', () => {
    const { rerender } = render(<Heading lines="Settings" animate={false} narrow />);
    const eh = () => screen.getByTestId('eh');
    expect(eh()).not.toHaveClass('go');
    expect(eh()).toHaveClass('nar');
    rerender(<Heading lines="Settings" animate narrow />);
    expect(eh()).not.toHaveClass('go');
  });

  it('keeps the entrance class across re-renders once it started', () => {
    const { rerender } = render(<Heading lines="Picks" animate />);
    expect(screen.getByTestId('eh')).toHaveClass('go');
    rerender(<Heading lines="Picks" animate={false} />);
    expect(screen.getByTestId('eh')).toHaveClass('go');
  });

  it('renders the kicker with hash ticks and a muted stat, hidden when decorative', () => {
    const { container } = render(
      <Heading lines="Director" as="h3" kicker={{ label: 'Section 03', stat: 'of 07', decorative: true }} />,
    );
    const kick = container.querySelector('.kick');
    expect(kick).toHaveTextContent('Section 03of 07');
    expect(kick).toHaveAttribute('aria-hidden', 'true');
    expect(kick?.querySelector('.hash')).not.toBeNull();
    expect(kick?.querySelector('.m')).toHaveTextContent('of 07');
  });
});
