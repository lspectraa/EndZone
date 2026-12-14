import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { InputState } from '../lib/input/activeInput';
import { ControllerHints } from './ControllerHints';

const legend = () => screen.getByRole('note', { name: 'Controls' });
const chips = () => [...legend().querySelectorAll('kbd')].map((k) => k.textContent);
const labels = () => [...legend().querySelectorAll('.cl')].map((k) => k.textContent);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('ControllerHints', () => {
  it('shows Xbox glyphs while an Xbox pad (or a Deck) is the active input', () => {
    const pad: InputState = { active: 'pad', family: 'xbox' };
    render(<ControllerHints input={pad} tv={false} screen="watch" settingsOpen={false} />);
    expect(chips()).toEqual(['D-pad', 'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu']);
    expect(labels()).toEqual([
      'Move',
      'Select · pin',
      'Back',
      'Sound',
      'Fullscreen',
      'Pages',
      'Volume',
      'Tile menu · layout',
      'Settings',
    ]);
    expect(legend()).toHaveClass('k-xbox');
  });

  it('shows PlayStation symbols with spoken names', () => {
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'playstation' }}
        tv
        screen="home"
        settingsOpen={false}
      />,
    );
    expect(chips()).toEqual(['D-pad', '✕', '○', '△', 'L1', 'R1', 'Create', 'Options']);
    expect(screen.getByLabelText('Cross')).toHaveTextContent('✕');
    expect(screen.getByLabelText('Circle')).toHaveTextContent('○');
  });

  it('shows keyboard keys, and leaves out hints with no key, when the keyboard is active', () => {
    render(
      <ControllerHints
        input={{ active: 'keyboard', family: 'xbox' }}
        tv
        screen="watch"
        settingsOpen={false}
      />,
    );
    expect(chips()).toEqual(['Arrows', 'Enter', 'Esc', 'V', 'F']);
    expect(labels()).not.toContain('Pages');
    expect(legend()).toHaveClass('k-key');
  });

  it('names the settings actions while Settings is open', () => {
    render(<ControllerHints input={{ active: 'pad', family: 'xbox' }} tv screen="watch" settingsOpen />);
    expect(labels()).toContain('Sections');
    expect(labels()).toContain('Close settings');
    expect(labels()).not.toContain('Sound');
  });

  it('offers the Steam keyboard in TV mode while a text field has focus', () => {
    const field = document.createElement('input');
    field.type = 'search';
    document.body.appendChild(field);
    render(
      <ControllerHints input={{ active: 'pad', family: 'xbox' }} tv screen="news" settingsOpen={false} />,
    );
    expect(legend()).not.toHaveTextContent('opens the keyboard');
    act(() => field.focus());
    expect(legend()).toHaveTextContent('Steam+Xopens the keyboard');
    expect(labels()).toContain('Type');
    act(() => field.blur());
    expect(legend()).not.toHaveTextContent('opens the keyboard');
  });

  it('does not offer the Steam keyboard off TV mode', () => {
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    render(
      <ControllerHints
        input={{ active: 'pad', family: 'xbox' }}
        tv={false}
        screen="news"
        settingsOpen={false}
      />,
    );
    expect(legend()).not.toHaveTextContent('opens the keyboard');
  });
});
