import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import { SituationBar } from './SituationBar';

const eru = { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: 6 as number | null };
const lks = { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null };

function lineX(el: Element | null, attr: 'x1' | 'x2') {
  return Number(el?.getAttribute(attr));
}

describe('SituationBar', () => {
  it('leaves the clock out where the page has its own (ez-032), and keeps the rest', () => {
    const g = (over: Parameters<typeof game>[1]) =>
      game('g', { away: eru, home: lks, clockLabel: 'Q4 3:12', situationLabel: '', ...over });
    const { container, rerender } = render(
      <SituationBar clock={false} game={g({ sport: 'basketball', possession: 'home' })} />,
    );
    expect(container).toHaveTextContent(/^LKS ball$/);
    rerender(<SituationBar clock={false} game={g({ sport: 'soccer', detail: { yellow: [2, 1] } })} />);
    expect(container).toHaveTextContent('ERU 2 LKS 1 yellow cards');
    expect(container).not.toHaveTextContent('3:12');
    rerender(<SituationBar game={g({ sport: 'basketball', possession: 'home' })} />);
    expect(container).toHaveTextContent('Q4 3:12LKS ball');
    rerender(<SituationBar clock={false} game={g({ situationLabel: '1st & Goal · CWT 4' })} />);
    expect(container.querySelector('[data-clock]')).toBeNull();
  });

  it('sets each endzone name parallel to its goal line', () => {
    const { container } = render(<SituationBar game={game('g')} />);
    const angle = (el: Element | null) => {
      const m = /rotate\(([-\d.]+)/.exec(el?.getAttribute('transform') ?? '');
      return Number(m?.[1]);
    };
    const line = (p: string) => {
      const goal = container.querySelector(`[data-goal="${p}"]`)!;
      return {
        x1: Number(goal.getAttribute('x1')),
        y1: Number(goal.getAttribute('y1')),
        x2: Number(goal.getAttribute('x2')),
        y2: Number(goal.getAttribute('y2')),
      };
    };
    const away = line('0');
    const home = line('100');
    const awayUp = (Math.atan2(away.y1 - away.y2, away.x1 - away.x2) * 180) / Math.PI;
    const homeDown = (Math.atan2(home.y2 - home.y1, home.x2 - home.x1) * 180) / Math.PI;
    expect(angle(container.querySelector('[data-ez="away"]'))).toBeCloseTo(awayUp, 1);
    expect(angle(container.querySelector('[data-ez="home"]'))).toBeCloseTo(homeDown, 1);
    expect(angle(container.querySelector('[data-ez="away"]'))).not.toBeCloseTo(-90, 0);
    expect(angle(container.querySelector('[data-ez="home"]'))).not.toBeCloseTo(90, 0);
  });

  it('draws the sideline field, the ball on the line of scrimmage, and the red zone', () => {
    const { container } = render(<SituationBar game={game('g')} />);
    expect(screen.getByText('1ST & GOAL')).toBeInTheDocument();
    expect(screen.getByText('CWT BALL')).toBeInTheDocument();
    expect(screen.getByText('RED ZONE')).toBeInTheDocument();
    const ball = container.querySelector('[data-ball]');
    const los = container.querySelector('[data-los]');
    expect(ball).toHaveAttribute('data-spot', '96');
    expect(Number(ball?.getAttribute('cx'))).toBeCloseTo((lineX(los, 'x1') + lineX(los, 'x2')) / 2, 1);
    expect(container.querySelector('[data-rz]')).toHaveAttribute('data-from', '80');
    expect(container.querySelector('[data-rz]')).toHaveAttribute('data-to', '100');
    expect(container.querySelector('[data-arrow]')).toHaveAttribute('data-dir', '1');
  });

  it('puts the line to gain on the goal line for goal-to-go, on the side being attacked', () => {
    const away = game('g', {
      away: eru,
      home: lks,
      situationLabel: '1st & Goal · LKS 6',
      possession: 'away',
      redZone: true,
    });
    const { container, rerender } = render(<SituationBar game={away} />);
    const goal = container.querySelector('[data-goal="100"]');
    const ltg = container.querySelector('[data-ltg]');
    expect(ltg).toHaveAttribute('data-ltg', '100');
    expect(lineX(ltg, 'x1')).toBeCloseTo(lineX(goal, 'x1'), 1);
    expect(lineX(ltg, 'x2')).toBeCloseTo(lineX(goal, 'x2'), 1);
    expect(container.querySelector('[data-arrow]')).toHaveAttribute('data-dir', '1');
    expect(container.querySelector('[data-rz]')).toHaveAttribute('data-from', '80');

    rerender(
      <SituationBar
        game={game('g', {
          away: eru,
          home: lks,
          situationLabel: '1st & Goal · ERU 6',
          possession: 'home',
          redZone: true,
        })}
      />,
    );
    const near = container.querySelector('[data-goal="0"]');
    const back = container.querySelector('[data-ltg]');
    expect(back).toHaveAttribute('data-ltg', '0');
    expect(lineX(back, 'x1')).toBeCloseTo(lineX(near, 'x1'), 1);
    expect(container.querySelector('[data-arrow]')).toHaveAttribute('data-dir', '-1');
    expect(container.querySelector('[data-rz]')).toHaveAttribute('data-from', '0');
    expect(container.querySelector('[data-rz]')).toHaveAttribute('data-to', '20');
    expect(screen.getByText('LKS BALL')).toBeInTheDocument();
  });

  it('steps a numbered distance toward the goal the offence is driving to', () => {
    const { container } = render(
      <SituationBar
        game={game('g', {
          away: eru,
          home: lks,
          situationLabel: '4th & 2 · ERU 21',
          possession: 'home',
          redZone: false,
          clockLabel: 'Q3 7:01',
        })}
      />,
    );
    expect(container.querySelector('[data-los]')).toHaveAttribute('data-spot', '21');
    expect(container.querySelector('[data-ltg]')).toHaveAttribute('data-ltg', '19');
    expect(container.querySelector('[data-arrow]')).toHaveAttribute('data-dir', '-1');
    expect(screen.getByText('4TH & 2')).toBeInTheDocument();
    expect(screen.getByText('AT ERU 21')).toBeInTheDocument();
    expect(screen.getByText('Q3 7:01')).toBeInTheDocument();
    expect(screen.queryByText('RED ZONE')).toBeNull();
    const arrow = container.querySelector('[data-arrow] line');
    expect(lineX(arrow, 'x2')).toBeLessThan(lineX(arrow, 'x1'));
  });

  it('points the other way when the away team has the ball', () => {
    const { container } = render(
      <SituationBar
        game={game('g', {
          away: eru,
          home: lks,
          situationLabel: '2nd & 7 · LKS 38',
          possession: 'away',
          redZone: false,
        })}
      />,
    );
    expect(container.querySelector('[data-los]')).toHaveAttribute('data-spot', '62');
    expect(container.querySelector('[data-ltg]')).toHaveAttribute('data-ltg', '69');
    const arrow = container.querySelector('[data-arrow] line');
    expect(lineX(arrow, 'x2')).toBeGreaterThan(lineX(arrow, 'x1'));
    expect(screen.getByText('ERU BALL')).toBeInTheDocument();
  });

  it('keeps the clock plate on desktop and leaves it off the phone', () => {
    const g = game('g', {
      away: eru,
      home: lks,
      situationLabel: '4th & 2 · ERU 21',
      possession: 'home',
      clockLabel: 'Q3 7:01',
      redZone: false,
    });
    const { container, rerender } = render(<SituationBar game={g} />);
    expect(container.querySelector('[data-clock]')).toHaveTextContent('Q3 7:01');
    rerender(<SituationBar game={g} mob />);
    expect(container.querySelector('[data-clock]')).toBeNull();
    expect(screen.getByText('4TH & 2')).toBeInTheDocument();
  });

  it('does not draw a line of scrimmage when there is no live down', () => {
    const { container, rerender } = render(
      <SituationBar
        game={game('g', {
          away: eru,
          home: lks,
          situationLabel: 'Kickoff · ERU 35',
          possession: 'away',
          redZone: false,
        })}
      />,
    );
    expect(container.querySelector('.field-ind')).toBeNull();
    expect(container.querySelector('[data-los]')).toBeNull();
    expect(screen.getByText('Kickoff · ERU 35')).toBeInTheDocument();
    rerender(
      <SituationBar
        game={game('g', { situationLabel: 'Punt · LKS 42', possession: 'home', redZone: false })}
      />,
    );
    expect(container.querySelector('.field-ind')).toBeNull();
    expect(screen.getByText('Punt · LKS 42')).toBeInTheDocument();
    rerender(
      <SituationBar
        game={game('g', { situationLabel: 'Try (PAT) · JFS 3', possession: 'home', redZone: false })}
      />,
    );
    expect(container.querySelector('[data-los]')).toBeNull();
    expect(screen.getByText('Try (PAT) · JFS 3')).toBeInTheDocument();
  });

  it('goes idle in a break or at halftime', () => {
    const { rerender } = render(
      <SituationBar game={game('g', { breakState: 'break', clockLabel: 'Q4 1:02' })} />,
    );
    expect(screen.getByText('Commercial · Q4 1:02')).toBeInTheDocument();
    rerender(<SituationBar game={game('g', { status: 'halftime' })} />);
    expect(screen.getByText('Halftime · back when play resumes')).toBeInTheDocument();
  });

  it('hides hoops and hockey rows the feed did not send', () => {
    const { rerender } = render(
      <SituationBar game={game('h', { sport: 'basketball', clockLabel: 'Q4 3:12', possession: 'away' })} />,
    );
    expect(screen.getByText('Q4 3:12')).toBeInTheDocument();
    expect(screen.getByText('CWT ball')).toBeInTheDocument();
    expect(screen.queryByText(/run/)).toBeNull();
    expect(screen.queryByText(/Fouls/)).toBeNull();
    rerender(
      <SituationBar
        game={game('h', { sport: 'college_basketball', clockLabel: '1st half 10:09', possession: null })}
      />,
    );
    expect(screen.getByText('1st half 10:09')).toBeInTheDocument();
    expect(screen.queryByText(/ball/)).toBeNull();
    rerender(<SituationBar game={game('k', { sport: 'hockey', clockLabel: '8:41' })} />);
    expect(screen.getByText('8:41')).toBeInTheDocument();
    expect(screen.queryByText(/power play/)).toBeNull();
    expect(screen.queryByText(/Shots/)).toBeNull();
  });

  it('shows the soccer minute, stoppage time and cards, and nothing the feed did not send', () => {
    const pitch = (over = {}) => game('s', { sport: 'soccer', clockLabel: "67'", possession: null, ...over });
    const { container, rerender } = render(<SituationBar game={pitch()} />);
    expect(container.querySelector('.sb-soccer')).toBeTruthy();
    expect(screen.getByText("67'")).toBeInTheDocument();
    expect(screen.queryByText(/ball/)).toBeNull();
    expect(screen.queryByText(/cards/)).toBeNull();
    expect(screen.queryByText(/stoppage/)).toBeNull();
    rerender(
      <SituationBar
        game={pitch({ clockLabel: "90+3'", detail: { added: 3, yellow: [2, 0], red: [0, 1] } })}
      />,
    );
    expect(screen.getByText('stoppage time')).toBeInTheDocument();
    expect(screen.getByText('CWT 2 IWS 0 yellow cards')).toBeInTheDocument();
    expect(screen.getByText('CWT 0 IWS 1 red cards')).toBeInTheDocument();
    rerender(<SituationBar game={pitch({ detail: { red: [0, 1] } })} />);
    expect(screen.getByText('CWT 0 IWS 1 red cards')).toBeInTheDocument();
  });

  it('draws college basketball as a court with the ball and the half clock', () => {
    const { container } = render(
      <SituationBar
        game={game('c', { sport: 'college_basketball', clockLabel: '2nd half 13:20', possession: 'home' })}
      />,
    );
    expect(container.querySelector('.sb-hoops')).toBeTruthy();
    expect(screen.getByText('2nd half 13:20')).toBeInTheDocument();
    expect(screen.getByText('IWS ball')).toBeInTheDocument();
  });
});
