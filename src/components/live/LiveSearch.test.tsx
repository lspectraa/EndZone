import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BACK, useBackLayer } from '../../lib/backStack';
import { sendKey } from '../../lib/input/focusNav';
import { useControllerInput } from '../../lib/input/useControllerInput';
import { LiveSearch } from './LiveSearch';

function Harness({ onBack }: { onBack: () => void }) {
  const [query, setQuery] = useState('Coldwater');
  useControllerInput({ onAction: vi.fn() });
  useBackLayer(true, onBack, BACK.settings);
  return <LiveSearch query={query} onQuery={setQuery} />;
}

describe('LiveSearch controller back', () => {
  it('clears a non-empty query on controller B before a back layer closes', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(<Harness onBack={onBack} />);
    const box = screen.getByRole('searchbox', { name: 'Search games' });
    await user.click(box);
    expect(box).toHaveValue('Coldwater');
    act(() => {
      sendKey('Escape', box);
    });
    expect(box).toHaveValue('');
    expect(onBack).not.toHaveBeenCalled();
  });

  it('lets controller B close a back layer when the search box is empty', () => {
    const onBack = vi.fn();
    function Empty() {
      const [query, setQuery] = useState('');
      useControllerInput({ onAction: vi.fn() });
      useBackLayer(true, onBack, BACK.settings);
      return <LiveSearch query={query} onQuery={setQuery} />;
    }
    render(<Empty />);
    const box = screen.getByRole('searchbox', { name: 'Search games' });
    box.focus();
    act(() => {
      sendKey('Escape', box);
    });
    expect(onBack).toHaveBeenCalled();
  });
});
