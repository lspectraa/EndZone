import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { clip } from '../../test/clips';
import { game } from '../../test/fixtures';
import { PhoneClips } from './LiveBoard';

const fav = [{ id: 'cwt', name: 'Coldwater Tech', abbr: 'CWT', sport: 'college_football' }];
const other = game('g2', {
  away: { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: null },
  home: { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null },
});

describe('phone clips filters', () => {
  it('filters to My teams and On the wall from the linked game', async () => {
    const user = userEvent.setup();
    render(
      <PhoneClips
        strip="list"
        clips={[
          clip('a', { gameId: 'g1', title: 'Coldwater Tech highlights' }),
          clip('b', { gameId: 'g2' }),
          clip('c', { title: 'Coldwater Tech extra' }),
        ]}
        games={[game('g1'), other]}
        now={0}
        favorites={fav}
        wallIds={['g2']}
        onPlay={vi.fn()}
        onSettings={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('button', { name: /^Play clip/ })).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'My teams' }));
    expect(screen.getAllByRole('button', { name: /^Play clip/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Coldwater Tech highlights/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'On the wall' }));
    expect(screen.getAllByRole('button', { name: /^Play clip/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Clip b/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getAllByRole('button', { name: /^Play clip/ })).toHaveLength(3);
  });

  it('says when a clip filter matches nothing', async () => {
    const user = userEvent.setup();
    render(
      <PhoneClips
        strip="list"
        clips={[clip('a', { gameId: 'g2' })]}
        games={[other]}
        now={0}
        favorites={fav}
        onPlay={vi.fn()}
        onSettings={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'My teams' }));
    expect(screen.getByText('No clips for your teams.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Play clip/ })).toBeNull();
  });
});
